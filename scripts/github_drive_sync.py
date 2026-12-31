#!/usr/bin/env python3
"""Standalone scheduled ingestion for the PRIVATE repository, no ChatGPT connector.

Google Drive uses a service account granted Viewer on the exact source folder.
The only credential input is GitHub Actions' GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON secret.
A failed/incomplete download never changes the repository snapshot.
"""
from __future__ import annotations
import argparse
import json
import os
import re
import shutil
import tempfile
from pathlib import Path
from drive_sync import FOLDER, MIMES, ROOT, prepare

SCOPE="https://www.googleapis.com/auth/drive.readonly"
FOLDER_MIME="application/vnd.google-apps.folder"
MAX_BYTES=25_000_000

def drive_client():
    from google.oauth2 import service_account
    from googleapiclient.discovery import build
    raw=os.environ.get("GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON")
    if not raw:
        raise RuntimeError("Configure GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON in repository Actions secrets.")
    try:
        credentials=service_account.Credentials.from_service_account_info(json.loads(raw),scopes=[SCOPE])
    except Exception:
        # Never print the supplied credential value or parsed secret.
        raise RuntimeError("Invalid Google service account configuration.") from None
    return build("drive","v3",credentials=credentials,cache_discovery=False)

def enumerate_folder(drive,folder_id):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,120}",folder_id):
        raise ValueError("Invalid folder ID.")
    root=drive.files().get(fileId=folder_id,fields="id,mimeType,trashed",supportsAllDrives=True).execute(num_retries=3)
    if root.get("mimeType")!=FOLDER_MIME or root.get("trashed"):
        raise ValueError("Configured source is not an available folder.")
    pending=[folder_id];visited=set();seen=set();files=[]
    while pending:
        parent=pending.pop()
        if parent in visited:continue
        visited.add(parent)
        page_token=None
        while True:
            page=drive.files().list(
                q=f"'{parent}' in parents and trashed = false",
                fields="nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink,size,capabilities(canDownload))",
                pageSize=1000,pageToken=page_token,supportsAllDrives=True,
                includeItemsFromAllDrives=True,
            ).execute(num_retries=3)
            for f in page.get("files",[]):
                fid=f["id"]
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,120}",fid):
                    raise ValueError("Unexpected Drive file ID.")
                if f["mimeType"]==FOLDER_MIME:
                    pending.append(fid);continue
                # Never follow shortcuts or unsupported types into another source.
                if f["mimeType"] not in MIMES or fid in seen:continue
                seen.add(fid)
                if not f.get("modifiedTime") or not f.get("webViewLink"):
                    raise ValueError(f"Missing required Drive metadata for file {fid}.")
                files.append({"id":fid,"title":f["name"],"mime_type":f["mimeType"],
                              "modified_time":f["modifiedTime"],"display_url":f["webViewLink"],
                              "size":int(f.get("size","0")),"can_download":f.get("capabilities",{}).get("canDownload",False)})
            page_token=page.get("nextPageToken")
            if not page_token:break
    return files

def download_changed(drive,files,prior,work):
    previous={s["driveId"]:s for s in prior["stories"]}
    work.mkdir(parents=True,exist_ok=True)
    for f in files:
        old=previous.get(f["id"])
        if old and old.get("modifiedTime")==f["modified_time"]:
            # Verify assets exist before reusing a repository story.
            if all((ROOT/"dist"/p).is_file() for p in [*old["images"],*old["zoomImages"],*([old["pdf"]] if old.get("pdf") else [])]):
                continue
            # Missing data must fail closed rather than reusing a broken story.
            raise RuntimeError(f"Repository snapshot is incomplete for {f['id']}.")
        if not f["can_download"] or not 0 < f["size"] <= MAX_BYTES:
            raise RuntimeError(f"Download unavailable or size exceeds limit for {f['id']}.")
        from googleapiclient.http import MediaIoBaseDownload
        dest=work/f["id"]
        req=drive.files().get_media(fileId=f["id"],supportsAllDrives=True)
        with dest.open("wb") as fp:
            downloader=MediaIoBaseDownload(fp,req,chunksize=1024*1024)
            done=False
            while not done:
                _,done=downloader.next_chunk(num_retries=3)
                if fp.tell()>MAX_BYTES:raise RuntimeError("Download exceeded asset limit.")
        if not dest.stat().st_size or dest.stat().st_size!=f["size"]:
            raise RuntimeError(f"Incomplete download for {f['id']}.")
        # Detect source changes mid-download so we never pair old metadata with new bytes.
        check=drive.files().get(fileId=f["id"],fields="modifiedTime,size,trashed",supportsAllDrives=True).execute(num_retries=3)
        if check.get("trashed") or check.get("modifiedTime")!=f["modified_time"] or int(check.get("size","0"))!=f["size"]:
            raise RuntimeError(f"Source changed during download: {f['id']}.")
        f["local_path"]=str(dest)

def write_snapshot(catalog,work,dist,state):
    # Only called after full discovery, all downloads, and all image rendering succeed.
    staged=work/"assets";out=dist/"assets";out.mkdir(parents=True,exist_ok=True)
    if staged.is_dir():
        for p in staged.iterdir():
            if p.is_file():
                target=out/p.name
                if target.exists() and target.read_bytes()!=p.read_bytes():
                    raise RuntimeError(f"Immutable asset collision: {p.name}")
        for p in staged.iterdir():
            if p.is_file() and not (out/p.name).exists():shutil.copy2(p,out/p.name)
    # Existing assets are kept for history and old links. Never auto-delete source data.
    tmp=dist/"stories.json.tmp"
    tmp.write_text(json.dumps(catalog["stories"],ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    tmp.replace(dist/"stories.json")
    state.write_text(json.dumps({"sourceFolderId":FOLDER,"syncedAt":catalog["syncedAt"],"storyCount":len(catalog["stories"])},indent=2)+"\n",encoding="utf-8")

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--apply",action="store_true",help="Write the verified result to the repository; default is dry-run.")
    args=p.parse_args()
    dist=ROOT/"dist";state=ROOT/"sync"/"state.json"
    prior={"sourceFolderId":FOLDER,"stories":json.loads((dist/"stories.json").read_text())}
    drive=drive_client()
    with tempfile.TemporaryDirectory(prefix="ocb-drive-") as d:
        work=Path(d);files=enumerate_folder(drive,FOLDER)
        download_changed(drive,files,prior,work/"downloads")
        catalog=prepare({"sourceFolderId":FOLDER,"complete":True,"files":files},prior,work)
        changed=catalog["stories"]!=prior["stories"]
        print(f"Verified {len(files)} source publications; {len(catalog['stories'])} stories, {sum(s['pages'] for s in catalog['stories'])} pages; content changed: {changed}.")
        if args.apply and changed:write_snapshot(catalog,work,dist,state)
        elif not args.apply:print("Dry-run: repository untouched.")
        else:print("No content changes; repository untouched.")
if __name__=="__main__":
    main()
