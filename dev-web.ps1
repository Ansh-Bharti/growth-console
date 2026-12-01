# Local dev launcher for the growth-console frontend.
# vite.config.ts requires these env vars and does not read a .env file itself.
# Ports are offset from ads-app-console (5173 / 8080) so both projects can run at once.
$env:PORT = "5174"
$env:BASE_PATH = "/"
$env:API_PROXY_TARGET = "http://localhost:8081"
$env:NODE_ENV = "development"
pnpm --filter @workspace/growth-console run dev
