import React from "react";
import { Activity } from "lucide-react";
import { buildCheckinHistoryRows } from "../../../utils/checkinHistoryRows.js";

/**
 * C46 (batch 29): the client's own check-in history list, on the plan
 * tab of the client app. One entry per submitted check-in, newest first —
 * approved entries and pending ones (a pending entry carries its
 * "بانتظار المراجعة" badge, so the client sees the submission was
 * received instead of an empty area). A value the stored row does not
 * carry renders as "—", never an invented number.
 */
export default function CheckinHistorySection({ checkins = [] }) {
  const rows = buildCheckinHistoryRows(checkins);

  return (
    <div
      style={{
        background: "#FFFFFF",
        borderRadius: "16px",
        border: "1px solid #E2E8F0",
        padding: "16px",
        boxShadow: "0 1px 3px rgba(0, 0, 0, 0.03)",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "8px",
          marginBottom: "4px",
        }}
      >
        <div
          style={{
            width: "32px",
            height: "32px",
            borderRadius: "8px",
            background: "#ECFDF5",
            border: "1px solid #A7F3D0",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "#059669",
          }}
        >
          <Activity size={18} />
        </div>
        <div>
          <strong
            style={{
              fontSize: "0.84rem",
              color: "#0F172A",
              fontWeight: 800,
              display: "block",
            }}
          >
            سجل المتابعات الأسبوعية
          </strong>
          <span style={{ fontSize: "0.68rem", color: "#64748B" }}>
            كل متابعة بعتها، من الأحدث للأقدم
          </span>
        </div>
      </div>

      {rows.length === 0 ? (
        <p
          style={{
            fontSize: "0.76rem",
            color: "#64748B",
            margin: "12px 0 0 0",
            lineHeight: 1.6,
          }}
        >
          لا توجد متابعات مسجلة بعد — أول متابعة تبعتها هتظهر هنا.
        </p>
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            marginTop: "12px",
          }}
        >
          {rows.map((row, index) => {
            const dateStr = row.date
              ? new Date(row.date).toLocaleDateString("ar-EG", {
                  day: "numeric",
                  month: "numeric",
                  year: "numeric",
                })
              : null;
            return (
              <div
                key={row.id ?? index}
                style={{
                  background: "#F8FAFC",
                  border: "1px solid #E2E8F0",
                  borderRadius: "12px",
                  padding: "12px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "8px",
                    flexWrap: "wrap",
                  }}
                >
                  <strong
                    style={{
                      fontSize: "0.8rem",
                      color: "#0F172A",
                      fontWeight: 800,
                    }}
                  >
                    {row.weekLabel}
                    {dateStr ? (
                      <span
                        style={{
                          fontSize: "0.7rem",
                          color: "#64748B",
                          fontWeight: 600,
                          marginRight: "6px",
                        }}
                      >
                        {dateStr}
                      </span>
                    ) : null}
                  </strong>
                  <span
                    style={{
                      fontSize: "0.68rem",
                      fontWeight: 800,
                      padding: "3px 8px",
                      borderRadius: "6px",
                      background: row.isApproved ? "#ECFDF5" : "#FFFBEB",
                      color: row.isApproved ? "#15803D" : "#B45309",
                      border: row.isApproved
                        ? "1px solid #BBF7D0"
                        : "1px solid #FDE68A",
                    }}
                  >
                    {row.statusLabel}
                  </span>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, 1fr)",
                    gap: "8px",
                  }}
                >
                  <div
                    style={{
                      background: "#FFFFFF",
                      padding: "8px 10px",
                      borderRadius: "10px",
                      border: "1px solid #F1F5F9",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "0.66rem",
                        color: "#64748B",
                        display: "block",
                      }}
                    >
                      الوزن
                    </span>
                    <strong
                      style={{
                        fontSize: "0.8rem",
                        color: "#0F172A",
                        fontWeight: 800,
                      }}
                    >
                      {row.weightKg !== null ? `${row.weightKg} كجم` : "—"}
                    </strong>
                  </div>
                  <div
                    style={{
                      background: "#FFFFFF",
                      padding: "8px 10px",
                      borderRadius: "10px",
                      border: "1px solid #F1F5F9",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "0.66rem",
                        color: "#64748B",
                        display: "block",
                      }}
                    >
                      محيط الخصر
                    </span>
                    <strong
                      style={{
                        fontSize: "0.8rem",
                        color: "#0F172A",
                        fontWeight: 800,
                      }}
                    >
                      {row.waistCm !== null ? `${row.waistCm} سم` : "—"}
                    </strong>
                  </div>
                  <div
                    style={{
                      background: "#FFFFFF",
                      padding: "8px 10px",
                      borderRadius: "10px",
                      border: "1px solid #F1F5F9",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "0.66rem",
                        color: "#64748B",
                        display: "block",
                      }}
                    >
                      الالتزام بالدايت
                    </span>
                    <strong
                      style={{
                        fontSize: "0.8rem",
                        color: "#0F172A",
                        fontWeight: 800,
                      }}
                    >
                      {row.adherencePercent !== null
                        ? `${row.adherencePercent}%`
                        : "—"}
                    </strong>
                  </div>
                  <div
                    style={{
                      background: "#FFFFFF",
                      padding: "8px 10px",
                      borderRadius: "10px",
                      border: "1px solid #F1F5F9",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "0.66rem",
                        color: "#64748B",
                        display: "block",
                      }}
                    >
                      الطاقة
                    </span>
                    <strong
                      style={{
                        fontSize: "0.8rem",
                        color: "#0F172A",
                        fontWeight: 800,
                      }}
                    >
                      {row.energy !== null ? `${row.energy}/10` : "—"}
                    </strong>
                  </div>
                  <div
                    style={{
                      background: "#FFFFFF",
                      padding: "8px 10px",
                      borderRadius: "10px",
                      border: "1px solid #F1F5F9",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "0.66rem",
                        color: "#64748B",
                        display: "block",
                      }}
                    >
                      النوم
                    </span>
                    <strong
                      style={{
                        fontSize: "0.8rem",
                        color: "#0F172A",
                        fontWeight: 800,
                      }}
                    >
                      {row.sleep !== null ? `${row.sleep}/10` : "—"}
                    </strong>
                  </div>
                  <div
                    style={{
                      background: "#FFFFFF",
                      padding: "8px 10px",
                      borderRadius: "10px",
                      border: "1px solid #F1F5F9",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "0.66rem",
                        color: "#64748B",
                        display: "block",
                      }}
                    >
                      أيام التدريب
                    </span>
                    <strong
                      style={{
                        fontSize: "0.8rem",
                        color: "#0F172A",
                        fontWeight: 800,
                      }}
                    >
                      {row.workoutsCompleted !== null
                        ? `${row.workoutsCompleted} أيام`
                        : "—"}
                    </strong>
                  </div>
                </div>

                {row.coachNotes ? (
                  <div style={{ background: "#F0F9FF", border: "1px solid #BAE6FD", borderRadius: "10px", padding: "10px 12px" }}>
                    <span style={{ fontSize: "0.68rem", color: "#0369A1", fontWeight: 800, display: "block" }}>
                      رد الكوتش
                    </span>
                    <p style={{ margin: "4px 0 0", fontSize: "0.76rem", color: "#0F172A", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>
                      {row.coachNotes}
                    </p>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
