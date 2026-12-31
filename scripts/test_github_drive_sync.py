"""Offline tests for paginated recursive inventory and snapshot ingestion."""
import json,tempfile,unittest
from pathlib import Path
from github_drive_sync import enumerate_folder,download_changed,write_snapshot,FOLDER,ROOT
from drive_sync import prepare

class Result:
    def __init__(self,data):self.data=data
    def execute(self,**kw):return self.data
class FakeFiles:
    def get(self,**kwargs):return Result({"id":FOLDER,"mimeType":"application/vnd.google-apps.folder","trashed":False})
    def list(self,**kwargs):
        f=lambda fid,name:{"id":fid,"name":name,"mimeType":"application/pdf","modifiedTime":"2026-12-30T08:58:14.162Z","webViewLink":f"https://drive.google.com/file/d/{fid}/view","size":"198360","capabilities":{"canDownload":True}}
        parent=kwargs["q"].split("'")[1]
        if parent==FOLDER and not kwargs["pageToken"]:
            return Result({"files":[{"id":"subfolder","mimeType":"application/vnd.google-apps.folder"},f("first","first.pdf")],"nextPageToken":"page2"})
        if parent==FOLDER:
            return Result({"files":[f("second","second.pdf"),{"id":"shortcut","mimeType":"application/vnd.google-apps.shortcut"}]})
        return Result({"files":[f("third","third.pdf")]})
class FakeDrive:
    def files(self):return FakeFiles()
class TestSync(unittest.TestCase):
    def test_recursive_pagination(self):
        files=enumerate_folder(FakeDrive(),FOLDER)
        self.assertEqual({x["id"] for x in files},{"first","second","third"})
    def test_unchanged_reuses_existing_source(self):
        prior={"stories":json.loads((ROOT/"dist/stories.json").read_text())}
        files=[{"id":s["driveId"],"modified_time":s["modifiedTime"],"title":s["subtitle"],"mime_type":"application/pdf","display_url":s["url"]} for s in prior["stories"]]
        with tempfile.TemporaryDirectory() as d:
            work=Path(d);download_changed(None,files,prior,work/"downloads")
            c=prepare({"complete":True,"sourceFolderId":FOLDER,"files":files},prior,work)
            self.assertEqual(c["stories"],prior["stories"])
    def test_new_pdf_generates_preview_and_immutable_original(self):
        f={"id":"fixture-new","title":"Test bulletin.pdf","modified_time":"2026-12-31T00:00:00Z","mime_type":"application/pdf","display_url":"https://drive.google.com/file/d/fixture-new/view","local_path":str(ROOT/"dist/assets/qr-omni.pdf")}
        with tempfile.TemporaryDirectory() as d:
            work=Path(d);c=prepare({"complete":True,"sourceFolderId":FOLDER,"files":[f]},{"stories":[]},work)
            self.assertEqual(len(c["stories"]),1)
            story=c["stories"][0];self.assertEqual(story["status"],"Cần rà soát nội dung")
            self.assertEqual(story["pages"],1)
            self.assertTrue((work/story["images"][0]).is_file())
            self.assertTrue((work/story["pdf"]).is_file())
            dist=work/"out";dist.mkdir();write_snapshot(c,work,dist,work/"state.json")
            self.assertEqual(json.loads((dist/"stories.json").read_text()),c["stories"])
    def test_incomplete_inventory_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaises(ValueError):
                prepare({"complete":False,"sourceFolderId":FOLDER,"files":[]},{"stories":[]},Path(d))
if __name__=="__main__":unittest.main()
