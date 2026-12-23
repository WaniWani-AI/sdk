---
"@waniwani/kit": patch
---

A widget page that a host cached before a deployment still opens after it. The page links the script and stylesheet of its own build, and those files are gone once a new build is live, so the widget stayed blank and the host reported a timeout. The server now answers those old addresses with the widget's current script and stylesheet, on Node and on Vercel. Pages written by kit 1 open too. Upgrade and deploy; there is nothing to change in your app.
