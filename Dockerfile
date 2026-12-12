FROM n8nio/n8n:3.5.6

COPY --chown=node:node Earthworm_Agent_Workflow.json /opt/earthworm/workflow.json
COPY --chown=node:node deploy/n8n.mjs /opt/earthworm/n8n.mjs

ENTRYPOINT ["tini", "--", "node", "/opt/earthworm/n8n.mjs"]
