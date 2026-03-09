# Group Queue IPC Image Attachment Support

## Changes

1. Update `sendMessage` method signature to accept optional `imageAttachments` parameter
2. Include `imageAttachments` in the IPC message JSON payload
3. This allows images to be piped to running containers via IPC, fixing the issue where only the first image in a session was recognized

## Implementation

The IPC message format changes from:
```json
{"type": "message", "text": "..."}
```

To:
```json
{"type": "message", "text": "...", "imageAttachments": [{"relativePath": "attachments/img-xxx.jpg", "mediaType": "image/jpeg"}]}
```

This enables the agent-runner to load and send images even when they arrive via IPC piping (i.e., when the container is already running).
