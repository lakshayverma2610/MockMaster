import os
import requests

def download_file(url, folder):
    filename = url.split('/')[-1]
    filepath = os.path.join(folder, filename)
    print(f"Downloading {url} to {filepath}...")
    r = requests.get(url, stream=True)
    r.raise_for_status()
    with open(filepath, 'wb') as f:
        for chunk in r.iter_content(chunk_size=8192):
            f.write(chunk)
    print(f"Saved {filepath}")

# Face-API Models (ssdMobilenetv1)
face_api_urls = [
    "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/ssd_mobilenetv1_model-weights_manifest.json",
    "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/ssd_mobilenetv1_model-shard1",
    "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/ssd_mobilenetv1_model-shard2",
    "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/face_landmark_68_model-weights_manifest.json",
    "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/face_landmark_68_model.bin"
]
face_dir = "/Users/lakshayverma/Downloads/Mock Interview-1/static/models/faceapi"
for url in face_api_urls:
    download_file(url, face_dir)

# COCO-SSD Models (lite_mobilenet_v2)
coco_urls = [
    "https://storage.googleapis.com/tfjs-models/savedmodel/ssd_mobilenet_v2/model.json",
    "https://storage.googleapis.com/tfjs-models/savedmodel/ssd_mobilenet_v2/group1-shard1of2",
    "https://storage.googleapis.com/tfjs-models/savedmodel/ssd_mobilenet_v2/group1-shard2of2"
]
coco_dir = "/Users/lakshayverma/Downloads/Mock Interview-1/static/models/cocossd"
for url in coco_urls:
    download_file(url, coco_dir)

print("All models downloaded successfully.")
