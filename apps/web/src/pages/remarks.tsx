import { useGet } from "../lib";
import { Page } from "../shell";
import { useSession } from "../session";
import { Empty, Loading } from "../ui";

export default function Remarks() {
  const { outlet } = useSession();
  const f = useGet<{ summary: { count: number; average: number | null }; rows: { id: string; table_name: string; rating: number; comment: string | null; created_at: string }[] }>("/feedback");
  if (!f.data) return <Loading />;
  return (
    <Page>
      <h1 style={{ fontSize: 24 }}>Guest remarks</h1>
      <p className="hint">{f.data.summary.count ? `${f.data.summary.average} out of 5 from ${f.data.summary.count} guest${f.data.summary.count > 1 ? "s" : ""} at ${outlet.name}` : "Guests are asked after they request the bill from their table QR."}</p>
      {!f.data.rows.length ? <Empty>No remarks yet.</Empty> : f.data.rows.map((r) => (
        <article key={r.id} className="card col">
          <div className="row sp"><span className="starline" aria-label={`${r.rating} out of 5`}>{"★".repeat(r.rating)}{"☆".repeat(5 - r.rating)}</span><span className="muted small">Table {r.table_name} · {new Date(r.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span></div>
          {r.comment && <p style={{ margin: 0 }}>{r.comment}</p>}
        </article>
      ))}
    </Page>
  );
}
