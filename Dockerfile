# SAR Prototype — deployable image
FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

EXPOSE 3000
ENV NODE_ENV=production
ENV PORT=3000

# Init DB schema on start (idempotent), then run server
CMD ["sh", "-c", "node db/init.js && node server.js"]
