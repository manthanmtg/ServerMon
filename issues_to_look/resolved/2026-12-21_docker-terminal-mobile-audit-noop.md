# Docker terminal mobile audit

The mobile view optimizer reviewed the preset command buttons in
`src/modules/docker/ui/components/DockerTerminal.tsx`. They already use `h-11`
(44 px) on mobile and retain `sm:h-8` on wider screens. No UI change was needed.
