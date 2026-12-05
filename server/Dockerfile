FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
ENV DB_PATH=/data/app.db TOKEN_FILE=/data/token.txt HOST=0.0.0.0
VOLUME /data
EXPOSE 8787
CMD ["npx", "tsx", "src/index.ts"]
