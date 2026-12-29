# 1. Start with Node.js and work inside the /app folder.
FROM node:22-alpine
WORKDIR /app

# 2. Install the exact package versions from the lock file, skipping development tools.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# 3. Copy the API code and run it as the non-root user named node.
COPY src ./src
USER node

# 4. The API listens on port 5000 inside the Docker network.
EXPOSE 5000

# The /api/ready check passes only when the API can query PostgreSQL.
HEALTHCHECK --start-period=15s --timeout=8s \
  CMD wget --spider -q http://127.0.0.1:5000/api/ready || exit 1

# 5. Start the API when the container starts.
CMD ["node", "src/server.js"]
