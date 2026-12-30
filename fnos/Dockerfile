# fnOS-only image (ghcr.io/cliangl/cuesky-fnos). Separate from the
# original cuesky image and its release pipeline: same build recipe as
# community/Dockerfile, only the image labels differ. Build from a
# reviewed commit on main; see fnos/README.md.
# Use the exported public source tree as the build context.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN node -e 'if (require("./package.json").name !== "cuesky") throw Error("Use a CueSky public source kit")'
RUN npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
COPY . .
# Keep release artwork separate from the source build and out of public dist.
RUN mkdir /delivery && if [ -d bundled ]; then \
      test ! -L bundled && test -f bundled/alpine.cuesky && test ! -L bundled/alpine.cuesky && \
      node --input-type=module -e 'import {validatePacks,packagedAlpine} from "./community/mount.mjs"; if (!(await validatePacks([await packagedAlpine("dist")])).alpine) process.exit(1)' && \
      mkdir /delivery/bundled && chmod 444 bundled/alpine.cuesky && mv bundled/alpine.cuesky /delivery/bundled/ && \
      if [ -e bundled/feed.json ]; then \
        node --input-type=module -e 'import {releaseFeed} from "./community/gallery/sources.mjs"; if (!await releaseFeed("bundled")) process.exit(1)' && \
        mv bundled/feed.json /delivery/bundled/; \
      fi && rmdir bundled; \
    fi
ARG CUESKY_PUBLIC_RELEASE=0
# The gateway only forwards /app/com-cliang-cuesky, so assets named from a script must
# resolve relative to that script. The build fails if any root-relative asset
# name survives. The original image keeps the default build.
ENV CUESKY_RELATIVE_ASSETS=1
RUN npm run build && node --check dist/_worker.js && node --test community/server.test.mjs

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
LABEL org.opencontainers.image.source="https://github.com/CliangL/CueSky" org.opencontainers.image.version="0.1.10" org.opencontainers.image.title="cuesky-fnos" org.opencontainers.image.description="CueSky for fnOS unified gateway, based on CueSky 0.1.10"
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 CUESKY_CONTAINER=1 CUESKY_DATA=/data
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY --from=build /delivery/ ./
COPY --from=build /app/package.json /app/CONTENT.md /app/LICENSE /app/NOTICE.txt ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/layout.js /app/web/lanTarget.js /app/web/desktopBackup.js /app/web/deviceLinks.js ./web/
COPY --from=build /app/sky ./sky
COPY --from=build /app/web/landscape/numeric.js ./web/landscape/
COPY --from=build /app/community/fnos-access.mjs ./community/
COPY --from=build /app/community/server.mjs /app/community/extensions.mjs /app/community/updates.mjs /app/community/system-update.mjs /app/community/news.mjs /app/community/profiles.mjs /app/community/music.mjs /app/community/control.mjs /app/community/metrics.mjs /app/community/accounts.mjs /app/community/sessions.mjs /app/community/starter.mjs /app/community/validate.mjs /app/community/startup.mjs /app/community/publisher.pub /app/community/mount.mjs ./community/
COPY --from=build /app/community/public-icons.json ./community/
COPY --from=build /app/community/gallery/notices.mjs /app/community/gallery/transfer.mjs /app/community/gallery/manager.mjs /app/community/gallery/sealed.mjs /app/community/gallery/store.mjs /app/community/gallery/sources.mjs /app/community/gallery/channel.mjs ./community/gallery/
RUN chmod -R a+rX,go-w /app/community /app/dist /app/sky /app/web /app/package.json && if [ -f bundled/feed.json ]; then chmod 444 bundled/feed.json; fi
USER node
# Resolve transitive imports after the final COPY, without build dependencies.
RUN node --input-type=module -e 'await import("./community/server.mjs")'
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s --start-period=3s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "community/server.mjs"]
