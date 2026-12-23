FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit
COPY *.js schema.sql ./
COPY public/ public/
USER node
CMD ["node", "server.js"]
