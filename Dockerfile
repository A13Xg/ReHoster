FROM node:26

# The panel drives the host's Docker daemon through the mounted socket, so it
# needs the Docker CLI (plus the buildx plugin used by `docker build`).
COPY --from=docker:27-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:27-cli /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

RUN mkdir -p /app/data /app/logs /app/managed-apps

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

# server.js runs the idempotent DB init/migrations itself before listening.
CMD ["node", "src/server.js"]
