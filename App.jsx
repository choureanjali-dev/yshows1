import { useEffect, useState, useCallback } from "react";
import { api, auth } from "./api.js";

const CATS = ["Movies", "Concerts", "Sports", "Events", "Experiences"];
const fmt = d => new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const rs = n => (n === 0 ? "Free" : `₹${n.toLocaleString("en-IN")}`);

export default function App() {
  const [view, setView] = useState({ name: "home" });
  const [user, setUser] = useState(null);
  const [toast, setToast] = useState(null);
  const [theme, setTheme] = useState(localStorage.getItem("ys_theme") || "dark");
  const notify = useCallback((msg, err) => { setToast({ msg, err }); setTimeout(() => setToast(null), 4000); }, []);
  const go = (name, extra = {}) => { setView({ name, ...extra }); window.scrollTo(0, 0); };

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem("ys_theme", theme); }, [theme]);
  useEffect(() => { if (auth.token) api("/me").then(setUser).catch(() => auth.set(null)); }, []);
  const logout = () => { auth.set(null); setUser(null); go("home"); notify("Signed out"); };

  const P = { user, go, notify };
  return (<>
    <nav className="bar">
      <span className="logo" onClick={() => go("home")}>Y$hows</span>
      <span className="spacer" />
      {(user?.role === "organizer" || user?.role === "admin") && <button className="link" onClick={() => go("organizer")}>Organizer</button>}
      {user?.role === "admin" && <button className="link" onClick={() => go("admin")}>Admin</button>}
      {user && <button className="link" onClick={() => go("saved")}>Saved</button>}
      {user && <button className="link" onClick={() => go("bookings")}>My bookings</button>}
      <button className="link" aria-label="Toggle theme" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? "Light" : "Dark"}</button>
      {user ? <button className="link" onClick={logout}>Sign out ({user.name.split(" ")[0]})</button>
            : <button className="btn" onClick={() => go("login")}>Sign in</button>}
    </nav>
    <main>
      {view.name === "home" && <Home {...P} />}
      {view.name === "event" && <EventPage id={view.id} {...P} />}
      {view.name === "login" && <Login {...P} setUser={setUser} />}
      {view.name === "saved" && <Saved {...P} />}
      {view.name === "bookings" && <Bookings {...P} />}
      {view.name === "organizer" && <Organizer {...P} />}
      {view.name === "admin" && <Admin {...P} />}
    </main>
    {toast && <div className={"toast" + (toast.err ? " err" : "")} role="status">{toast.msg}</div>}
  </>);
}

function Home({ go, notify }) {
  const [f, setF] = useState({ q: "", city: "", category: "", sort: "upcoming" });
  const [items, setItems] = useState(null);
  useEffect(() => {
    setItems(null);
    const t = setTimeout(() => {
      const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
      api("/events?" + qs).then(setItems).catch(e => { notify(e.message, true); setItems([]); });
    }, 250);
    return () => clearTimeout(t);
  }, [f]);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  return (<>
    <section className="hero"><h1>Nights worth dressing up for</h1><p>Concerts, screenings, matches and one-off experiences, booked in a few taps.</p></section>
    <div className="filters">
      <input placeholder="Search events, venues, cities" value={f.q} onChange={set("q")} style={{ flex: 1, minWidth: 200 }} />
      <input placeholder="City" value={f.city} onChange={set("city")} />
      <select value={f.category} onChange={set("category")}><option value="">All categories</option>{CATS.map(c => <option key={c}>{c}</option>)}</select>
      <select value={f.sort} onChange={set("sort")}><option value="upcoming">Upcoming</option><option value="newest">Newest</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></select>
    </div>
    {items === null ? <div className="spin" /> : items.length === 0
      ? <div className="empty"><h3>No events found</h3><p>Try a different search, or organizers can publish the first one.</p></div>
      : <div className="grid">{items.map(e => (
        <div className="card" key={e.id} onClick={() => go("event", { id: e.id })}>
          <div className="poster" style={e.poster_url ? { backgroundImage: `url(${e.poster_url})` } : null}>{!e.poster_url && e.title[0]}</div>
          <div className="in"><span className="tag">{e.category}</span><h3 style={{ margin: "8px 0 4px" }}>{e.title}</h3>
            <div className="meta">{e.venue}, {e.city}<br />{fmt(e.starts_at)}</div>
            <div className="price" style={{ marginTop: 8 }}>{e.sold_out ? "Sold out" : `From ${rs(e.from_price)}`}</div></div>
        </div>))}</div>}
  </>);
}

function EventPage({ id, user, go, notify }) {
  const [e, setE] = useState(null), [tier, setTier] = useState(null), [qty, setQty] = useState(1), [busy, setBusy] = useState(false);
  useEffect(() => { api(`/events/${id}`).then(d => { setE(d); setTier(d.tiers.find(t => t.available > 0)?.id ?? null); }).catch(x => notify(x.message, true)); }, [id]);
  if (!e) return <div className="spin" />;
  const t = e.tiers.find(x => x.id === tier);
  const book = async () => {
    if (!user) return go("login");
    setBusy(true);
    try {
      const b = await api("/bookings", { method: "POST", body: { tier_id: tier, quantity: qty } });
      if (b.status === "confirmed") { notify("Booking confirmed: " + b.booking_code); return go("bookings"); }
      new window.Razorpay({
        key: b.key_id, order_id: b.order_id, amount: b.amount * 100, currency: "INR", name: "Y$hows", description: e.title,
        theme: { color: "#D4AF37" },
        handler: async r => {
          try { await api("/payments/verify", { method: "POST", body: r }); notify("Payment verified. Booking confirmed"); go("bookings"); }
          catch (x) { notify(x.message, true); }
        },
        modal: { ondismiss: () => notify("Payment cancelled. Your seats are held for a few minutes", true) },
      }).open();
    } catch (x) { notify(x.message, true); } finally { setBusy(false); }
  };
  return (<>
    <div className="poster" style={{ aspectRatio: "21/9", borderRadius: 6, ...(e.poster_url ? { backgroundImage: `url(${e.poster_url})` } : {}) }}>{!e.poster_url && e.title}</div>
    <div className="row" style={{ marginTop: 20 }}><h1 style={{ flex: 1 }}>{e.title}</h1>
      <button className="btn ghost" onClick={async () => { if (!user) return go("login"); try { const r = await api(`/favourites/${e.id}`, { method: "POST" }); notify(r.saved ? "Saved" : "Removed from saved"); } catch (x) { notify(x.message, true); } }}>Save</button>
      <button className="btn ghost" onClick={() => { const u = location.href; navigator.share ? navigator.share({ title: e.title, url: u }) : navigator.clipboard.writeText(u).then(() => notify("Link copied")); }}>Share</button></div>
    <p className="meta">{e.category} · {e.venue}, {e.city} · {fmt(e.starts_at)}</p>
    <p>{e.description}</p>
    <div className="panel"><h3>Tickets</h3>
      {e.tiers.map(x => (<label key={x.id} className="row" style={{ padding: "6px 0", opacity: x.available ? 1 : .4 }}>
        <input type="radio" name="tier" disabled={!x.available} checked={tier === x.id} onChange={() => setTier(x.id)} />
        <span style={{ flex: 1 }}>{x.name} <span className="meta">({x.available ? `${x.available} left` : "sold out"})</span></span><span className="price">{rs(x.price)}</span></label>))}
      <div className="row" style={{ marginTop: 12 }}>
        <select value={qty} onChange={ev => setQty(+ev.target.value)} aria-label="Quantity">{Array.from({ length: Math.min(10, t?.available || 1) }, (_, i) => <option key={i}>{i + 1}</option>)}</select>
        <button className="btn" disabled={busy || !t} onClick={book}>{t ? `Book ${qty} for ${rs(t.price * qty)}` : "Sold out"}</button></div></div>
    {e.terms && <div className="panel"><h3>Terms</h3><p className="meta">{e.terms}</p></div>}
  </>);
}

function Login({ go, notify, setUser }) {
  const [mode, setMode] = useState("login"), [f, setF] = useState({ name: "", email: "", password: "", as_organizer: false }), [busy, setBusy] = useState(false);
  const submit = async ev => {
    ev.preventDefault(); setBusy(true);
    try { const r = await api(`/auth/${mode}`, { method: "POST", body: f }); auth.set(r.token); setUser(r.user); notify(`Welcome, ${r.user.name.split(" ")[0]}`); go("home"); }
    catch (x) { notify(x.message, true); } finally { setBusy(false); }
  };
  const set = k => e => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (<form className="stack" onSubmit={submit}>
    <h2>{mode === "login" ? "Sign in" : "Create your account"}</h2>
    {mode === "register" && <input required placeholder="Full name" value={f.name} onChange={set("name")} />}
    <input required type="email" placeholder="Email" value={f.email} onChange={set("email")} />
    <input required type="password" minLength={8} placeholder="Password (8+ characters)" value={f.password} onChange={set("password")} />
    {mode === "register" && <label className="row"><input type="checkbox" checked={f.as_organizer} onChange={set("as_organizer")} /> I want to host events</label>}
    <button className="btn" disabled={busy}>{mode === "login" ? "Sign in" : "Create account"}</button>
    <button type="button" className="link" onClick={() => setMode(mode === "login" ? "register" : "login")}>{mode === "login" ? "New here? Create an account" : "Have an account? Sign in"}</button>
  </form>);
}

function Bookings({ notify }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { api("/bookings").then(setRows).catch(e => { notify(e.message, true); setRows([]); }); }, []);
  if (!rows) return <div className="spin" />;
  return (<><h2>My bookings</h2>{rows.length === 0 ? <div className="empty">No bookings yet. Find something to go to on the home page.</div> :
    <table><thead><tr><th>Code</th><th>Event</th><th>Tickets</th><th>Amount</th><th>Status</th></tr></thead><tbody>
      {rows.map(b => <tr key={b.code}><td>{b.code}</td><td>{b.event}<div className="meta">{fmt(b.starts_at)}</div></td><td>{b.quantity} × {b.tier}</td><td>{rs(b.amount)}</td><td>{b.status}{b.qr && <img src={b.qr} alt={`QR ticket ${b.code}`} width="96" height="96" style={{ display: "block", marginTop: 6, background: "#fff" }} />}</td></tr>)}</tbody></table>}</>);
}

const blank = { title: "", category: "Concerts", city: "", venue: "", starts_at: "", description: "", poster_url: "", terms: "", tiers: [{ name: "General", price: 0, total: 100 }] };
function Organizer({ notify }) {
  const [list, setList] = useState(null), [f, setF] = useState(blank), [busy, setBusy] = useState(false);
  const load = () => api("/organizer/events").then(setList).catch(e => { notify(e.message, true); setList([]); });
  useEffect(() => { load(); }, []);
  const set = k => e => setF({ ...f, [k]: e.target.value });
  const setTier = (k, v) => setF({ ...f, tiers: [{ ...f.tiers[0], [k]: v }] });
  const save = publish => async ev => {
    ev.preventDefault(); setBusy(true);
    try { await api(`/organizer/events?publish=${publish}`, { method: "POST", body: f }); notify(publish ? "Submitted for review" : "Draft saved"); setF(blank); load(); }
    catch (x) { notify(x.message, true); } finally { setBusy(false); }
  };
  const submit = async id => { try { await api(`/organizer/events/${id}/submit`, { method: "POST" }); notify("Submitted for review"); load(); } catch (x) { notify(x.message, true); } };
  return (<><h2>Organizer dashboard</h2>
    <div className="panel"><h3>Create event</h3>
      <form className="stack" onSubmit={save(true)}>
        <input required placeholder="Event title" value={f.title} onChange={set("title")} />
        <select value={f.category} onChange={set("category")}>{CATS.map(c => <option key={c}>{c}</option>)}</select>
        <div className="row"><input required placeholder="City" value={f.city} onChange={set("city")} /><input required placeholder="Venue" value={f.venue} onChange={set("venue")} /></div>
        <input required type="datetime-local" value={f.starts_at} onChange={set("starts_at")} />
        <div className="row"><input required placeholder="Ticket type" value={f.tiers[0].name} onChange={e => setTier("name", e.target.value)} />
          <input required type="number" min="0" style={{ width: 110 }} placeholder="Price ₹" value={f.tiers[0].price} onChange={e => setTier("price", +e.target.value)} />
          <input required type="number" min="1" style={{ width: 110 }} placeholder="Quantity" value={f.tiers[0].total} onChange={e => setTier("total", +e.target.value)} /></div>
        <input placeholder="Poster image URL" value={f.poster_url} onChange={set("poster_url")} />
        <textarea rows={3} placeholder="Description" value={f.description} onChange={set("description")} />
        <textarea rows={2} placeholder="Terms and cancellation policy" value={f.terms} onChange={set("terms")} />
        <div className="row"><button className="btn" disabled={busy}>Submit for review</button><button type="button" className="btn ghost" disabled={busy} onClick={save(false)}>Save draft</button></div>
      </form></div>
    {!list ? <div className="spin" /> : list.length === 0 ? <div className="empty">You haven't created any events yet.</div> :
      <table><thead><tr><th>Event</th><th>Status</th><th>Sold</th><th>Revenue</th><th /></tr></thead><tbody>
        {list.map(e => <tr key={e.id}><td>{e.title}</td><td>{e.status}</td><td>{e.tickets_sold}</td><td>{rs(e.revenue)}</td>
          <td>{(e.status === "draft" || e.status === "rejected") && <button className="link" onClick={() => submit(e.id)}>Submit</button>}</td></tr>)}</tbody></table>}</>);
}

function Admin({ notify }) {
  const [list, setList] = useState(null);
  const load = () => api("/admin/events?status=pending").then(setList).catch(e => { notify(e.message, true); setList([]); });
  useEffect(() => { load(); }, []);
  const act = async (id, a) => { try { await api(`/admin/events/${id}/${a}`, { method: "POST" }); notify(a === "approve" ? "Published" : "Rejected"); load(); } catch (x) { notify(x.message, true); } };
  if (!list) return <div className="spin" />;
  return (<><AdminStats notify={notify} /><h2>Events awaiting review</h2>{list.length === 0 ? <div className="empty">Nothing to review right now.</div> :
    <table><tbody>{list.map(e => <tr key={e.id}><td>{e.title}<div className="meta">{e.city} · {fmt(e.starts_at)}</div></td>
      <td className="row"><button className="btn" onClick={() => act(e.id, "approve")}>Approve</button><button className="btn ghost" onClick={() => act(e.id, "reject")}>Reject</button></td></tr>)}</tbody></table>}</>);
}

function Saved({ go, notify }) {
  const [items, setItems] = useState(null);
  useEffect(() => { api("/favourites").then(setItems).catch(e => { notify(e.message, true); setItems([]); }); }, []);
  if (!items) return <div className="spin" />;
  return (<><h2>Saved events</h2>{items.length === 0 ? <div className="empty">Nothing saved. Tap Save on any event to keep it here.</div> :
    <div className="grid">{items.map(e => <div className="card" key={e.id} onClick={() => go("event", { id: e.id })}><div className="in"><h3>{e.title}</h3><div className="meta">{e.venue}, {e.city}<br />{fmt(e.starts_at)}</div></div></div>)}</div>}</>);
}

function AdminStats({ notify }) {
  const [s, setS] = useState(null);
  useEffect(() => { api("/admin/stats").then(setS).catch(e => notify(e.message, true)); }, []);
  if (!s) return null;
  return <div className="grid" style={{ marginBottom: 28 }}>{[["Users", s.users], ["Organizers", s.organizers], ["Events", s.events], ["Published", s.published], ["Paid bookings", s.bookings], ["Revenue", rs(s.revenue)]].map(([k, v]) =>
    <div className="panel" key={k} style={{ margin: 0 }}><div className="meta">{k}</div><h2 className="price">{v}</h2></div>)}</div>;
}
