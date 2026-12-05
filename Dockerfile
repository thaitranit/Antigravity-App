FROM node:22-alpine

WORKDIR /app

COPY package.json relay-server.js ./
COPY lib ./lib
COPY public ./public

ENV PORT=3847
ENV HOST=0.0.0.0
ENV RELAY_STATE_FILE=/data/relay-state.json

EXPOSE 3847

CMD ["node", "relay-server.js"]
