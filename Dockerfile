# EarsMixer server image. See "Docker" in README.md for how to run it.

# Everything here is JavaScript, so one build works for every processor and the
# final stage only copies files. Building for arm64 then needs no emulation.
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev && mkdir /data

FROM node:22-bookworm-slim
LABEL org.opencontainers.image.title="EarsMixer" \
      org.opencontainers.image.description="Personal monitor mixing server for digital mixing desks" \
      org.opencontainers.image.source="https://github.com/joeclack/EarsMixer" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/index.js /app/LICENSE ./
COPY --from=build /app/lib ./lib
COPY --from=build /app/web ./web
COPY --from=build /app/tools/linux-launcher.cjs ./tools/
COPY --from=build /app/installer/version.inc.iss ./installer/
COPY --from=build --chown=node:node /data /data

# Port 8080 because the server doesn't run as root, and host networking doesn't
# let other users open port 80.
ENV NODE_ENV=production \
    OSC_WEBMIXER_HOME=/data \
    OSC_WEBMIXER_WEB_PORT=8080
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
    CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.OSC_WEBMIXER_WEB_PORT}/api/connection`).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "tools/linux-launcher.cjs"]
