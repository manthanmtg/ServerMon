# Dead code export scan

A scan of non-CLI source exports found no confidently unused exports. CLI-only exports used within their own modules were left unchanged because the shipped bundle and release contract require extra care. Revisit with a broader dead-code category in a future run.
