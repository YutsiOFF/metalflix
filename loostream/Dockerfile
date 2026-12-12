FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=7000

COPY server.mjs ./
COPY src ./src
COPY config ./config

# Aucune dépendance : le service tourne sur les modules internes de Node.
EXPOSE 7000
CMD ["node", "server.mjs"]
