# Local dev launcher for the growth-console api-server.
# PORT is read from ../../.env (repo root .env) by the start script. Set to 8081
# so it does not collide with ads-app-console's api-server on 8080.
pnpm --filter @workspace/api-server run dev
