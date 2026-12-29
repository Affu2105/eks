# Stage 1. Use Node.js to build the React website.
FROM node:22-alpine AS build
WORKDIR /app

# Install packages first so Docker can reuse them when only the source code changes.
COPY package.json package-lock.json ./
RUN npm ci

# Copy only the files needed for the frontend build.
COPY index.html vite.config.js ./
COPY src ./src

# React uses /api by default. Vite writes the finished website to /app/dist.
ARG VITE_API_URL=/api
RUN npm run build

# Stage 2. Use Nginx to serve the finished website.
FROM nginx:1.30-alpine
COPY --from=build /app/dist /usr/share/nginx/html

# This configuration sends /api requests to the backend container.
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Nginx starts on port 80. Compose maps it to localhost:5173 by default.
EXPOSE 80

# Check that the home page loads without saving a copy.
HEALTHCHECK --start-period=10s --timeout=5s \
  CMD wget --spider -q http://127.0.0.1/ || exit 1
