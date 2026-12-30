# Markdown editor accessibility verification

The endpoint Markdown editor has no accessible name on its editing surface and suppresses its focus outline. A small change adding a CodeMirror content label and visible focus outline was attempted, but the focused `MarkdownEditor.test.tsx` suite failed: its `EditorView` mock does not provide `contentAttributes.of`. The change was reverted under the accessibility prompt's verification protocol.

Update the CodeMirror test mock and verify the accessible name and focus indicator when revisiting this improvement.
