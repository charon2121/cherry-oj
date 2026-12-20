package contract

// 节点控制协议唯一真源：contracts/judge-node.schema.json。
// NodeRegistration 声明节点身份、访问地址、可判语言、实际准入容量和墙钟倍率。
// 不上报机器事实，也没有「环境」分组：控制面按节点路由，标定按题目 × 语言。
type NodeRegistration struct {
	NodeID      string   `json:"nodeId"`
	SessionID   string   `json:"sessionId"`
	Endpoint    string   `json:"endpoint"`
	Languages   []string `json:"languages"`
	Parallelism int      `json:"parallelism"`
	QueueSize   int      `json:"queueSize"`
	ClockRatio  int64    `json:"clockRatio"`
}
type NodeHeartbeat struct {
	NodeID    string `json:"nodeId"`
	SessionID string `json:"sessionId"`
}
type NodeLease struct {
	NodeID          string `json:"nodeId"`
	LeaseDurationNs int64  `json:"leaseDurationNs"`
}
