-- Risk scores must compare exactly against the quarantine threshold.
-- As float4 ("real"), 0.7 was stored as 0.699999988, so a chunk scoring
-- exactly the threshold slipped past quarantine during retrieval (found by
-- the prompt-injection red team). Store them as exact numerics instead.
alter table documents alter column risk_score type numeric(4, 3) using round(risk_score::numeric, 3);
alter table chunks alter column risk_score type numeric(4, 3) using round(risk_score::numeric, 3);
