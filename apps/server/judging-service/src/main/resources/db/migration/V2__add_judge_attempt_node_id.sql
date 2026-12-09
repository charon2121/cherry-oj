-- 记录每次判题尝试路由到的节点，用于故障排查与跨实例重试避让已失败节点。
ALTER TABLE judge_attempt
    ADD COLUMN node_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL AFTER lease_token;
