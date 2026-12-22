# Security audit: link rendering

Reviewed the LLM chat Markdown renderer, app links, and self-service install link. The reviewed links use `noopener noreferrer`, and the Markdown renderer skips HTML and uses react-markdown's default URL filtering. Security posture strong in this sample; no code change was warranted.
