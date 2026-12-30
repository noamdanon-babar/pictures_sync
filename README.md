<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/fa09b4e4-5d58-45d8-ad5b-450beb8b69fc

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Run with Docker

On the server, with Docker Compose installed:

1. Create the folders and make sure your user owns them:
   `sudo mkdir -p /srv/mediasync/photos /srv/mediasync/data && sudo chown -R $(id -u):$(id -g) /srv/mediasync`
2. Copy the settings file and fill in the paths (a password is optional):
   `cp .env.docker.example .env`
3. Build and start:
   `docker compose up -d --build`
4. Open `http://<server-address>:3000`.

To update: `git pull && docker compose up -d --build`

The connection is plain HTTP, so use it only on a trusted home network, or put an HTTPS reverse proxy in front of it.
Do not expose the port to the internet. Without `APP_PASSWORD`, anyone on the network can view and delete photos.
