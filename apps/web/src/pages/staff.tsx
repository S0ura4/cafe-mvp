import { useState } from "react";
import { ROLES } from "@app/shared";
import { post, ROLE, useAct, useGet } from "../lib";
import { useSession } from "../session";
import { Chip, Field, Loading, Modal } from "../ui";
import { Page } from "../shell";

export default function Staff() {
  const { me } = useSession();
  const list = useGet<any[]>("/staff");
  const [edit, setEdit] = useState<any>(null);
  const toggle = useAct((u: any) => post(`/staff/${u.id}`, { active: !u.active }, "PUT"), { ok: "Updated" });
  if (!list.data) return <Loading />;
  return (
    <Page>
      <div className="row sp"><h1 style={{ fontSize: 24 }}>Staff</h1><button className="btn primary" onClick={() => setEdit({})}>+ Add staff</button></div>
      <div className="card"><div className="tablewrap"><table className="stack">
        <thead><tr><th>Name</th><th>Role</th><th>Outlet</th><th>Phone</th><th>Status</th><th /></tr></thead>
        <tbody>{list.data.map((u) => (
          <tr key={u.id}><td><b>{u.name}</b></td><td data-label="Role">{ROLE[u.role]}</td><td data-label="Outlet">{u.outlet_name ?? "All outlets"}</td><td data-label="Phone">{u.phone}</td><td data-label="Status">{u.active ? <Chip kind="green">Active</Chip> : <Chip kind="gray">Disabled</Chip>}</td>
            <td className="right nowrap"><button className="btn sm" onClick={() => setEdit(u)}>Edit / reset PIN</button> {u.id !== me.user.id && <button className="btn sm" onClick={() => toggle.mutate(u)}>{u.active ? "Disable" : "Enable"}</button>}</td></tr>))}</tbody>
      </table></div></div>
      <p className="hint">Staff log in on shared phones and tablets by choosing their name and typing a PIN. Disabled staff keep their history but cannot log in.</p>
      {edit && <Edit u={edit} onClose={() => setEdit(null)} />}
    </Page>
  );
}

function Edit({ u, onClose }: { u: any; onClose: () => void }) {
  const { me } = useSession();
  const [f, setF] = useState({ name: u.name ?? "", role: u.role ?? "waiter", pin: "", phone: u.phone ?? "", outletId: u.outlet_id ?? me.outlets[0]?.id ?? "" });
  const save = useAct(() => (u.id ? post(`/staff/${u.id}`, { name: f.name, role: f.role, pin: f.pin || undefined, phone: f.phone || undefined }, "PUT") : post("/staff", { name: f.name, role: f.role, pin: f.pin, phone: f.phone || undefined, outletId: ["owner", "manager"].includes(f.role) ? null : f.outletId })), { ok: "Saved", onDone: onClose });
  return (
    <Modal title={u.id ? `Edit ${u.name}` : "Add staff"} onClose={onClose}>
      <Field label="Name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
      <div className="fgrid">
        <Field label="Role"><select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.filter((r) => r !== "owner" || me.user.role === "owner").map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}</select></Field>
        <Field label={u.id ? "New PIN (leave empty to keep)" : "PIN (4 to 6 digits)"}><input type="password" inputMode="numeric" maxLength={6} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, "") })} /></Field>
      </div>
      {!u.id && me.outlets.length > 1 && !["owner", "manager"].includes(f.role) && <Field label="Works at"><select value={f.outletId} onChange={(e) => setF({ ...f, outletId: e.target.value })}>{me.outlets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>}
      <Field label="Phone"><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
      <button className="btn primary lg" disabled={f.name.length < 2 || (!u.id && f.pin.length < 4) || (!!f.pin && f.pin.length < 4) || save.isPending} onClick={() => save.mutate(undefined)}>Save</button>
    </Modal>
  );
}
