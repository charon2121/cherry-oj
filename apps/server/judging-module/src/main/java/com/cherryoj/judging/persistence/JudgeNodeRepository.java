package com.cherryoj.judging.persistence;

import com.cherryoj.judging.api.JudgeNodeDtos.Registration;
import com.cherryoj.judging.api.NodeAvailability;
import com.cherryoj.judging.formal.FormalProperties;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class JudgeNodeRepository {
    private final JdbcTemplate jdbc;

    private final long wallRatio;
    private final Clock clock;

    private final ApplicationEventPublisher events;

    public JudgeNodeRepository(
            JdbcTemplate jdbc, FormalProperties formal, Clock clock, ApplicationEventPublisher events) {
        this.events = events;
        this.wallRatio = formal.wallRatio();
        this.clock = clock;
        this.jdbc = jdbc;
    }

    public void lockRegistry() {
        jdbc.queryForObject("SELECT id FROM judge_node_registry_lock WHERE id=1 FOR UPDATE", Integer.class);
    }

    private static final String SELECT = """
            SELECT n.node_id, BIN_TO_UUID(n.session_id) session_id, n.endpoint, n.lease_expires_at
            FROM judge_node n
            """;

    private static Node row(java.sql.ResultSet rs, int ignored) throws java.sql.SQLException {
        return new Node(
                rs.getString("node_id"),
                rs.getString("session_id"),
                rs.getString("endpoint"),
                rs.getObject("lease_expires_at", LocalDateTime.class));
    }

    public Node find(String id) {
        var rows = jdbc.query(SELECT + " WHERE n.node_id=?", JudgeNodeRepository::row, id);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    public Node findForUpdate(String id) {
        var rows = jdbc.query(SELECT + " WHERE n.node_id=? FOR UPDATE", JudgeNodeRepository::row, id);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    /** 注册时每个节点至少声明一门语言，集合为空也就没有在线节点。 */
    public Set<String> onlineLanguages(LocalDateTime now) {
        return Set.copyOf(jdbc.queryForList("""
                SELECT DISTINCT lang.language_id
                FROM judge_node n
                CROSS JOIN JSON_TABLE(n.languages_json, '$[*]' COLUMNS(language_id VARCHAR(32) PATH '$')) lang
                WHERE n.lease_expires_at > ? AND n.clock_ratio = ?
                """, String.class, now, wallRatio));
    }

    /** 在线且声明了该语言的节点。 */
    public List<Node> online(String languageId, LocalDateTime now) {
        return jdbc.query(
                SELECT
                        + " WHERE n.lease_expires_at>? AND n.clock_ratio=? AND JSON_CONTAINS(n.languages_json, JSON_QUOTE(?)) ORDER BY n.node_id",
                JudgeNodeRepository::row,
                now,
                wallRatio,
                languageId);
    }

    public void register(Registration r, String languages, LocalDateTime now, LocalDateTime expiry) {
        jdbc.update(
                """
                INSERT INTO judge_node(node_id,session_id,endpoint,languages_json,parallelism,queue_size,clock_ratio,
                                       lease_expires_at,created_at,updated_at)
                VALUES (?,UUID_TO_BIN(?),?,CAST(? AS JSON),?,?,?,?,?,?) AS incoming
                ON DUPLICATE KEY UPDATE
                    cooldown_until=IF(judge_node.session_id=incoming.session_id, judge_node.cooldown_until, NULL),
                    session_id=incoming.session_id, endpoint=incoming.endpoint, languages_json=incoming.languages_json,
                    parallelism=incoming.parallelism, queue_size=incoming.queue_size, clock_ratio=incoming.clock_ratio,
                    lease_expires_at=incoming.lease_expires_at, updated_at=incoming.updated_at
                """,
                r.nodeId(),
                r.sessionId(),
                r.endpoint(),
                languages,
                r.parallelism(),
                r.queueSize(),
                r.clockRatio(),
                expiry,
                now,
                now);
        jdbc.update(
                "INSERT IGNORE INTO judge_node_session(node_id,session_id,registered_at) VALUES(?,UUID_TO_BIN(?),?)",
                r.nodeId(),
                r.sessionId(),
                now);
        events.publishEvent(new NodeAvailability(r.nodeId()));
    }

    public boolean knownSession(String id, String session) {
        return jdbc.queryForObject(
                        "SELECT COUNT(*) FROM judge_node_session WHERE node_id=? AND session_id=UUID_TO_BIN(?)",
                        Integer.class,
                        id,
                        session)
                != 0;
    }

    public boolean heartbeat(String id, LocalDateTime now, LocalDateTime expiry, boolean recovered) {
        boolean updated = jdbc.update(
                        "UPDATE judge_node SET lease_expires_at=?,updated_at=? WHERE node_id=? AND clock_ratio=?",
                        expiry,
                        now,
                        id,
                        wallRatio)
                == 1;
        if (updated && recovered) events.publishEvent(new NodeAvailability(id));
        return updated;
    }

    public Set<String> languages(String nodeId) {
        return Set.copyOf(jdbc.queryForList("""
                SELECT lang.language_id
                FROM judge_node n
                CROSS JOIN JSON_TABLE(n.languages_json, '$[*]' COLUMNS(language_id VARCHAR(32) PATH '$')) lang
                WHERE n.node_id=?
                """, String.class, nodeId));
    }

    public LocalDateTime nextChange(String languageId, LocalDateTime now) {
        return jdbc.queryForObject("""
                SELECT MIN(CASE WHEN n.cooldown_until>? THEN n.cooldown_until ELSE d.expires_at END)
                FROM judge_node n LEFT JOIN judge_node_dispatch d
                  ON d.node_id=n.node_id AND d.session_id=n.session_id AND d.expires_at>?
                WHERE n.lease_expires_at>? AND n.clock_ratio=? AND JSON_CONTAINS(n.languages_json, JSON_QUOTE(?))
                """, LocalDateTime.class, now, now, now, wallRatio, languageId);
    }

    /** 管理端总览：全部已登记节点，含已离线的，按 nodeId 排序。 */
    public List<Registered> registered() {
        return jdbc.query(
                "SELECT node_id, languages_json, clock_ratio, lease_expires_at, updated_at FROM judge_node ORDER BY node_id",
                (rs, ignored) -> new Registered(
                        rs.getString("node_id"),
                        rs.getString("languages_json"),
                        rs.getLong("clock_ratio"),
                        rs.getObject("lease_expires_at", LocalDateTime.class),
                        rs.getObject("updated_at", LocalDateTime.class)));
    }

    public record Candidate(Node node, int parallelism, int queueSize, int active, int formal, int trials) {
        public boolean hasSpace(boolean trial) {
            int capacity = parallelism + queueSize;
            return active < capacity && (!trial || trials < capacity / 2);
        }
    }

    public record Reservation(UUID token, Node node, String languageId, String workload, Duration duration) {}

    public List<Candidate> candidates(String languageId, LocalDateTime now) {
        return candidates(languageId, now, null);
    }

    private List<Candidate> candidates(String languageId, LocalDateTime now, String nodeId) {
        return jdbc.query(
                """
                SELECT n.node_id, BIN_TO_UUID(n.session_id) session_id, n.endpoint, n.lease_expires_at,
                       n.parallelism, n.queue_size, COUNT(d.token) active_count,
                       COUNT(CASE WHEN d.workload='FORMAL' THEN 1 END) formal_count,
                       COUNT(CASE WHEN d.workload='TRIAL' THEN 1 END) trial_count
                FROM judge_node n
                LEFT JOIN judge_node_dispatch d
                    ON d.node_id=n.node_id AND d.session_id=n.session_id AND d.expires_at>?
                WHERE n.lease_expires_at>? AND (n.cooldown_until IS NULL OR n.cooldown_until<=?)
                  AND n.clock_ratio=? AND JSON_CONTAINS(n.languages_json, JSON_QUOTE(?))
                  AND (? IS NULL OR n.node_id=?)
                GROUP BY n.node_id
                ORDER BY n.node_id
                """,
                (rs, i) -> new Candidate(
                        row(rs, i),
                        rs.getInt("parallelism"),
                        rs.getInt("queue_size"),
                        rs.getInt("active_count"),
                        rs.getInt("formal_count"),
                        rs.getInt("trial_count")),
                now,
                now,
                now,
                wallRatio,
                languageId,
                nodeId,
                nodeId);
    }

    // 候选列表只决定尝试顺序。锁住一个节点再重读会话、语言、冷却和全实例占用，事务在 HTTP 调用前结束。
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public boolean reserve(Reservation slot) {
        String id = slot.node().nodeId();
        var current = findForUpdate(id);
        if (current == null
                || !current.sessionId().equals(slot.node().sessionId())
                || !current.endpoint().equals(slot.node().endpoint())) return false;
        var now = now();
        var rows = candidates(slot.languageId(), now, id);
        if (rows.isEmpty() || !rows.getFirst().hasSpace("TRIAL".equals(slot.workload()))) return false;
        jdbc.update("DELETE FROM judge_node_dispatch WHERE node_id=? AND expires_at<=?", id, now);
        jdbc.update("""
                INSERT INTO judge_node_dispatch(token,node_id,session_id,workload,expires_at)
                VALUES (UUID_TO_BIN(?),?,UUID_TO_BIN(?),?,?)
                """, slot.token().toString(), id, current.sessionId(), slot.workload(), now.plus(slot.duration()));
        return true;
    }

    @Transactional
    public void release(Reservation slot, Duration cooldown) {
        var now = now();
        String token = slot.token().toString();
        if (!cooldown.isZero()) {
            // 旧请求的迟到失败不能让新会话冷却，迟到成功也不能清除同一会话的并发故障。
            jdbc.update(
                    """
                    UPDATE judge_node SET cooldown_until=?
                    WHERE node_id=? AND session_id=UUID_TO_BIN(?)
                      AND (cooldown_until IS NULL OR cooldown_until<?)
                      AND EXISTS (SELECT 1 FROM judge_node_dispatch WHERE token=UUID_TO_BIN(?) AND expires_at>?)
                    """,
                    now.plus(cooldown),
                    slot.node().nodeId(),
                    slot.node().sessionId(),
                    now.plus(cooldown),
                    token,
                    now);
        }
        if (jdbc.update("DELETE FROM judge_node_dispatch WHERE token=UUID_TO_BIN(?)", token) == 1)
            events.publishEvent(new NodeAvailability(slot.node().nodeId()));
    }

    private LocalDateTime now() {
        return LocalDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
    }

    public record Node(String nodeId, String sessionId, String endpoint, LocalDateTime leaseExpiresAt) {}

    public record Registered(
            String nodeId,
            String languagesJson,
            long clockRatio,
            LocalDateTime leaseExpiresAt,
            LocalDateTime lastSeenAt) {}
}
