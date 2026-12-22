FROM node:20-slim
RUN apt-get update && apt-get install -y ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY rtmp-server.js ./
EXPOSE 8080
ENV PORT=8080
CMD ["node", "rtmp-server.js"]
