import { useCallback, useEffect, useMemo, useState } from "react";
import { FaEdit, FaSearch, FaSpinner, FaTimes } from "react-icons/fa";
import { useSelector } from "react-redux";
import { toast } from "react-toastify";

const API_URL = import.meta.env.VITE_BASE_API_URL || "";
const normalizedStatus = (status) => {
  if (status === "completed") return "successful";
  if (status === "cancelled") return "failed";
  return status || "pending";
};
const formatMoney = (amount) => `৳${Number(amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateLabel = (date) => date ? new Date(date).toLocaleString() : "—";

const statusClasses = {
  pending: "bg-amber-100 text-amber-800",
  processing: "bg-blue-100 text-blue-800",
  successful: "bg-emerald-100 text-emerald-800",
  failed: "bg-rose-100 text-rose-800",
};

const WithdrawalRequests = () => {
  const token = useSelector((state) => state.auth.token) || localStorage.getItem("token");
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState(null);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`${API_URL}/withdrawTransactions`, {
        headers: { Authorization: `Bearer ${token || ""}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to load withdrawal requests");
      setRequests(Array.isArray(data) ? data : []);
    } catch (error) {
      toast.error(error.message || "Unable to load withdrawal requests");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const filteredRequests = useMemo(() => {
    const term = search.trim().toLowerCase();
    return requests.filter((request) => {
      const status = normalizedStatus(request.status);
      const matchesStatus = statusFilter === "all" || status === statusFilter;
      const inputsText = (request.userInputs || []).map((input) => `${input.label || ""} ${input.labelBD || ""} ${input.value || ""}`).join(" ");
      const searchable = [
        request._id,
        request.userInfo?.username,
        request.userInfo?.number,
        request.paymentMethod?.methodName,
        request.channel,
        inputsText,
      ].join(" ").toLowerCase();
      return matchesStatus && (!term || searchable.includes(term));
    });
  }, [requests, search, statusFilter]);

  const openEditor = (request) => {
    setEditing(request);
    setDraft({
      amount: String(request.amount ?? ""),
      channel: request.channel || "",
      status: normalizedStatus(request.status),
      reason: request.reason || "",
      userInputs: (request.userInputs || []).map((input) => ({
        ...input,
        value: input.value == null ? "" : String(input.value),
      })),
    });
  };

  const closeEditor = () => {
    if (saving) return;
    setEditing(null);
    setDraft(null);
  };

  const updateInput = (index, value) => {
    setDraft((current) => ({
      ...current,
      userInputs: current.userInputs.map((input, inputIndex) => inputIndex === index ? { ...input, value } : input),
    }));
  };

  const saveChanges = async (event) => {
    event.preventDefault();
    if (!editing || !draft) return;
    if (!Number.isFinite(Number(draft.amount)) || Number(draft.amount) <= 0) {
      toast.error("Enter a valid withdrawal amount.");
      return;
    }
    if (draft.status === "successful" && normalizedStatus(editing.status) !== "successful") {
      const confirmed = window.confirm(`Mark this request successful and deduct ${formatMoney(draft.amount)} from the customer's balance?`);
      if (!confirmed) return;
    }

    setSaving(true);
    try {
      const response = await fetch(`${API_URL}/withdrawTransactions/${editing._id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token || ""}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: Number(draft.amount),
          channel: draft.channel,
          status: draft.status,
          reason: draft.reason,
          userInputs: draft.userInputs,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Unable to update withdrawal request");

      toast.success(result.message || "Withdrawal request updated");
      setEditing(null);
      setDraft(null);
      await loadRequests();
    } catch (error) {
      toast.error(error.message || "Unable to update withdrawal request");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="mx-auto min-h-screen max-w-7xl bg-slate-50 p-4 sm:p-6">
      <div className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Banking · Withdraw</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 sm:text-3xl">Withdrawal Requests</h1>
          <p className="mt-1 text-sm text-slate-600">Review every customer request, correct submitted details, and update its processing status.</p>
        </div>
        <button onClick={loadRequests} disabled={loading} className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60">
          {loading && <FaSpinner className="animate-spin" />} Refresh
        </button>
      </div>

      <section className="mb-4 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-[1fr_220px]">
        <label className="relative block">
          <span className="sr-only">Search withdrawal requests</span>
          <FaSearch className="pointer-events-none absolute left-3 top-3.5 text-slate-400" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search username, number, method, destination, or request ID" className="w-full rounded-lg border border-slate-300 py-2.5 pl-10 pr-3 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-100" />
        </label>
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-emerald-600 focus:outline-none">
          <option value="all">All statuses</option>
          <option value="pending">Pending</option>
          <option value="processing">Processing</option>
          <option value="successful">Successful</option>
          <option value="failed">Failed</option>
        </select>
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-slate-600"><FaSpinner className="animate-spin" /> Loading requests…</div>
        ) : filteredRequests.length === 0 ? (
          <div className="p-12 text-center text-slate-600">No withdrawal requests match your search.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-100 text-xs uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Method / submitted data</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Submitted</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRequests.map((request) => {
                  const status = normalizedStatus(request.status);
                  return (
                    <tr key={request._id} className="align-top hover:bg-slate-50">
                      <td className="whitespace-nowrap px-4 py-4">
                        <div className="font-semibold text-slate-900">{request.userInfo?.username || "Unknown customer"}</div>
                        <div className="text-xs text-slate-500">{request.userInfo?.number || "No phone number"}</div>
                        <div className="mt-1 max-w-40 truncate font-mono text-[10px] text-slate-400" title={request._id}>{request._id}</div>
                      </td>
                      <td className="max-w-sm px-4 py-4">
                        <div className="font-medium text-slate-800">{request.paymentMethod?.methodName || "Unknown method"}</div>
                        <div className="text-xs text-slate-500">{request.paymentMethod?.gateway || request.channel || "—"}</div>
                        <div className="mt-2 space-y-1 text-xs text-slate-600">
                          {(request.userInputs || []).map((input, index) => (
                            <div key={`${input.name}-${index}`} className="break-words"><span className="font-medium">{input.labelBD || input.label || input.name}:</span> {input.value || "—"}</div>
                          ))}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-4 font-semibold text-slate-900">{formatMoney(request.amount)}</td>
                      <td className="whitespace-nowrap px-4 py-4 text-xs text-slate-600">{dateLabel(request.createdAt)}</td>
                      <td className="whitespace-nowrap px-4 py-4"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${statusClasses[status] || "bg-slate-100 text-slate-700"}`}>{status}</span></td>
                      <td className="whitespace-nowrap px-4 py-4">
                        {status === "successful" ? (
                          <span className="text-xs text-slate-500">Finalized</span>
                        ) : (
                          <button onClick={() => openEditor(request)} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800"><FaEdit /> Edit / update</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!loading && <div className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">Showing {filteredRequests.length} of {requests.length} requests</div>}
      </section>

      {editing && draft && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="withdrawal-editor-title">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="sticky top-0 flex items-start justify-between border-b border-slate-200 bg-white p-5">
              <div>
                <h2 id="withdrawal-editor-title" className="text-xl font-bold text-slate-900">Edit withdrawal request</h2>
                <p className="mt-1 text-xs text-slate-500">{editing.userInfo?.username || "Customer"} · {editing.paymentMethod?.methodName || "Payment method"}</p>
              </div>
              <button onClick={closeEditor} aria-label="Close editor" className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><FaTimes /></button>
            </div>
            <form onSubmit={saveChanges} className="space-y-5 p-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium text-slate-700">Amount
                  <input type="number" min="0.01" max="30000" step="0.01" required value={draft.amount} onChange={(event) => setDraft({ ...draft, amount: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 focus:border-emerald-600 focus:outline-none" />
                </label>
                <label className="block text-sm font-medium text-slate-700">Channel / gateway
                  <input value={draft.channel} onChange={(event) => setDraft({ ...draft, channel: event.target.value })} maxLength={120} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 focus:border-emerald-600 focus:outline-none" />
                </label>
                <label className="block text-sm font-medium text-slate-700">Request status
                  <select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 focus:border-emerald-600 focus:outline-none">
                    <option value="pending">Pending</option>
                    <option value="processing">Processing</option>
                    <option value="successful">Successful</option>
                    <option value="failed">Failed</option>
                  </select>
                </label>
                <label className="block text-sm font-medium text-slate-700">Failure reason / admin note
                  <input value={draft.reason} onChange={(event) => setDraft({ ...draft, reason: event.target.value })} maxLength={1000} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 focus:border-emerald-600 focus:outline-none" />
                </label>
              </div>

              <div>
                <h3 className="mb-2 font-semibold text-slate-800">Customer-submitted withdrawal data</h3>
                {draft.userInputs.length === 0 ? (
                  <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-500">This request has no additional submitted fields.</p>
                ) : (
                  <div className="space-y-3">
                    {draft.userInputs.map((input, index) => (
                      <label key={`${input.name}-${index}`} className="block text-sm font-medium text-slate-700">
                        {input.labelBD || input.label || input.name}
                        <input type="text" value={input.value} onChange={(event) => updateInput(index, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 focus:border-emerald-600 focus:outline-none" />
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-col-reverse justify-end gap-3 border-t border-slate-100 pt-4 sm:flex-row">
                <button type="button" onClick={closeEditor} disabled={saving} className="rounded-lg border border-slate-300 px-4 py-2.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-700 px-5 py-2.5 font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-60">
                  {saving && <FaSpinner className="animate-spin" />} {saving ? "Saving…" : "Save request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
};

export default WithdrawalRequests;
