# Telegram Image Vision Support

## Changes

1. Import `processImage` from `../image.js` and `GROUPS_DIR` from `../config.js`
2. Replace the simple `message:photo` handler with a full image processing handler that:
   - Downloads the largest photo size from Telegram API
   - Processes it with `processImage` (resize, convert to JPEG)
   - Saves to `groups/{group_name}/attachments/`
   - Stores message with `[Image: attachments/img-xxx.jpg] caption` format
   - Handles errors gracefully with fallback to `[Photo - 处理失败]`

## Implementation

The photo handler downloads images via HTTPS from Telegram's file API, processes them through the same pipeline as WhatsApp (sharp resize + JPEG conversion), and stores them in the group's attachments directory for the agent to load.
