# Works on any Docker host: Render, Railway, Koyeb, Fly.io, VPS, Coolify...
FROM node:20-slim

# git is required: a Baileys dependency is fetched from a git repo
# (npm error: spawn git ENOENT without it). Build tools cover any
# native modules that need compiling.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

# Keep-alive server port (hosts usually override with $PORT)
ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
