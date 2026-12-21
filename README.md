# Ochena — anonymous stranger chat (MVP)

An original, dependency-free Node.js implementation of an anonymous 1-to-1
text-chat site: random matching, region + interest preferences, typing
indicator, Next/End, report/block, 18+ gate, link blocking, and contact
details masked until both people have sent 10 messages. Chats live only in
server memory and are never written to disk.

## Run locally
```bash
node server.js          # http://localhost:3000
PORT=8080 node server.js
```
Open it in two different browsers (or a normal + private window) to test
matching: confirm 18+, Start chatting in both, and you will be paired.

## Publish free, with no domain (Render subdomain)
1. Push this folder to a GitHub repository.
2. Create a free account at render.com (signing up with GitHub is easiest).
3. New → Web Service → connect the repository. Render reads `render.yaml`
   in this folder, or set manually: runtime Node, build command
   `echo "No build step needed"`, start command `node server.js`, plan Free.
4. Deploy. Your site gets a free address like
   `https://ochena-chat.onrender.com` (exact name depends on availability).

Free-tier catch: the service sleeps after ~15 minutes without visitors and
takes about a minute to wake on the next visit, and matching state resets
when it sleeps. Fine for testing and early users; move to a paid instance
or a VPS when traffic grows. You can attach a real domain later without
changing the code.

## Publish on your own domain
Real-time matching needs a long-running Node server, so static hosting
(GitHub Pages, plain Cloudflare Pages) will not work on its own. Options:

1. **A small VPS** (any provider): install Node 18+, copy this folder,
   run `node server.js` behind Nginx/Caddy as a reverse proxy, point your
   domain's DNS A record at the server, and let Caddy/Nginx handle HTTPS.
   Use a process manager (systemd or pm2) so it restarts on reboot.
2. **A Node host** (Render, Railway, Fly.io, etc.): deploy this folder,
   set the start command to `node server.js`, then add your custom domain
   in the host's dashboard and create the DNS record it shows you.

Before opening it to the public you will also want: a real Terms/Privacy
page, a bot check (e.g. Cloudflare Turnstile), rate limiting / abuse
handling beyond the basics here, a report-review process, and capacity
planning — in-memory matching means one server process; scaling past that
needs a shared queue (e.g. Redis) and sticky sessions.

## Rename it
The brand "Ochena" is a placeholder. Change it in `public/index.html`
(title, logo, footer) before launching under your own name/domain.
