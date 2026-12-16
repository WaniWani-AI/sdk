---
"@waniwani/kit": minor
---

Every app answers `GET /health` with `200 {"status":"ok"}`, for a load balancer or a container orchestrator.

The Docker image installs the versions your lockfile names. `waniwani build` copies `package.json` and `bun.lock` or `package-lock.json` into `.waniwani/lockfile/`, and the generated `Dockerfile` installs from them, so two builds of the same commit get the same dependencies. Commit your lockfile to get this. Without one, the image installs the newest versions in range, as before. The commands do not change: `waniwani build`, then `docker build .waniwani`.
