
"""Publish the self-signing feed after the IPA is available in a GitHub release."""

import base64
import json
import os
import plistlib
import urllib.error
import urllib.request
import zipfile
from pathlib import Path


def api(path, method="GET", payload=None, missing_ok=False):
    request = urllib.request.Request(
        f"{os.environ['GITHUB_API_URL']}/repos/{os.environ['GITHUB_REPOSITORY']}/{path}",
        data=json.dumps(payload).encode() if payload is not None else None,
        headers={
            "Authorization": f"Bearer {os.environ['GH_TOKEN']}",
            "Accept": "application/vnd.github+json",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2022-11-28",
        },
        method=method,
    )
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        if missing_ok and error.code == 404:
            return None
        raise


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    tag = os.environ["TAG"]
    ipa = Path(os.environ["IPA"])
    release = api(f"releases/tags/{tag}")
    asset = next(asset for asset in release["assets"] if asset["name"] == ipa.name)
    if release["draft"] or asset["state"] != "uploaded" or asset["size"] != ipa.stat().st_size:
        raise RuntimeError("Release IPA is incomplete")

    with zipfile.ZipFile(ipa) as archive:
        info = plistlib.loads(archive.read("Payload/App.app/Info.plist"))
    version = info["CFBundleShortVersionString"]
    build = info["CFBundleVersion"]
    if tag != f"ios-v{version}.{build}":
        raise RuntimeError("Release tag does not match the IPA")

    raw = f"https://raw.githubusercontent.com/{repo}"
    source_url = f"{raw}/source/source.json"
    icon_url = f"{raw}/source/ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"
    description = "使用 Brew Guide 豆库生成五款黑白豆卡（热敏豆签、大字、规格表、日期牌、批号牌），支持硕方 T50、T56、T80 系列蓝牙直打。"
    current = {
        "version": version,
        "buildVersion": build,
        "date": release["published_at"],
        "localizedDescription": description,
        "downloadURL": asset["browser_download_url"],
        "size": asset["size"],
    }

    if api("git/ref/heads/source", missing_ok=True) is None:
        api("git/refs", "POST", {"ref": "refs/heads/source", "sha": os.environ["GITHUB_SHA"]})
    previous_file = api("contents/source.json?ref=source", missing_ok=True)
    previous = (
        json.loads(base64.b64decode(previous_file["content"]))["apps"][0]["versions"]
        if previous_file
        else []
    )
    versions = [current] + [
        item
        for item in previous
        if (item["version"], item["buildVersion"]) != (version, build)
    ]
    feed = {
        "name": "Brew Guide 自签源",
        "identifier": "com.chu3.brewguide.source",
        "sourceURL": source_url,
        "iconURL": icon_url,
        "apps": [{
            "name": "Brew Guide",
            "bundleIdentifier": info["CFBundleIdentifier"],
            "developerName": "Somno",
            "subtitle": "咖啡豆管理与热敏豆卡",
            "localizedDescription": description,
            "iconURL": icon_url,
            "tintColor": "1C1917",
            "version": version,
            "versionDate": current["date"],
            "versionDescription": description,
            "downloadURL": current["downloadURL"],
            "size": current["size"],
            "versions": versions,
        }],
        "news": [],
    }

    contents = (json.dumps(feed, ensure_ascii=False, indent=2) + "\n").encode()
    update = {
        "branch": "source",
        "message": f"Update Brew Guide self-signing source for {tag}",
        "content": base64.b64encode(contents).decode(),
    }
    if previous_file:
        if base64.b64decode(previous_file["content"]) == contents:
            return
        update["sha"] = previous_file["sha"]
    api("contents/source.json", "PUT", update)
    print(source_url)


if __name__ == "__main__":
    main()
