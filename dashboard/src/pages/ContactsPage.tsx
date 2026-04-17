import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Users, ExternalLink, Mail } from "lucide-react";
import {
  fetchContacts,
  deleteContact,
  createOutreach,
} from "@/api/client";
import Modal from "@/components/Modal";
import EmptyState from "@/components/EmptyState";

export default function ContactsPage() {
  const queryClient = useQueryClient();
  const [companyFilter, setCompanyFilter] = useState("");
  const [outreachModal, setOutreachModal] = useState<string | null>(null);
  const [outreachMsg, setOutreachMsg] = useState("");

  const contacts = useQuery({
    queryKey: ["contacts", companyFilter],
    queryFn: () => {
      const params: Record<string, string> = {};
      if (companyFilter) params.company = companyFilter;
      return fetchContacts(params);
    },
  });

  const deleteMut = useMutation({
    mutationFn: deleteContact,
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ["contacts"] }),
  });

  const outreachMut = useMutation({
    mutationFn: createOutreach,
    onSuccess: () => {
      setOutreachModal(null);
      setOutreachMsg("");
    },
  });

  const selectedContact = contacts.data?.find((c) => c.id === outreachModal);

  return (
    <div>
      <h1 className="text-lg font-semibold text-zinc-100 mb-6">Contacts</h1>

      {/* Filter */}
      <div className="mb-4">
        <input
          type="text"
          placeholder="Filter by company..."
          value={companyFilter}
          onChange={(e) => setCompanyFilter(e.target.value)}
          className="bg-zinc-900 border border-zinc-800 text-sm text-zinc-200 placeholder-zinc-600 px-3 py-2 w-full max-w-sm focus:outline-none focus:border-zinc-700"
        />
      </div>

      {/* Table */}
      <div className="bg-zinc-900 border border-zinc-800">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-800 text-left">
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Name
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Title
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider hidden md:table-cell">
                Company
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider hidden lg:table-cell">
                Email
              </th>
              <th className="px-5 py-3 font-medium text-zinc-500 text-xs uppercase tracking-wider">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {contacts.data?.map((contact) => (
              <tr
                key={contact.id}
                className="hover:bg-zinc-800/50 transition-colors"
              >
                <td className="px-5 py-3 text-zinc-200">{contact.name}</td>
                <td className="px-5 py-3 text-zinc-400">
                  {contact.title || "--"}
                </td>
                <td className="px-5 py-3 text-zinc-400 hidden md:table-cell">
                  {contact.company || "--"}
                </td>
                <td className="px-5 py-3 text-zinc-500 hidden lg:table-cell">
                  {contact.email || "--"}
                </td>
                <td className="px-5 py-3">
                  <div className="flex items-center gap-2">
                    {contact.linkedin_url && (
                      <a
                        href={contact.linkedin_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-400/70 hover:text-blue-400"
                      >
                        <ExternalLink size={14} />
                      </a>
                    )}
                    <button
                      onClick={() => setOutreachModal(contact.id)}
                      className="text-xs text-blue-400 hover:text-blue-300"
                    >
                      <Mail size={14} />
                    </button>
                    <button
                      onClick={() => deleteMut.mutate(contact.id)}
                      className="text-xs text-red-400/60 hover:text-red-400"
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {contacts.isLoading && (
          <p className="px-5 py-8 text-sm text-zinc-500 text-center">
            Loading contacts...
          </p>
        )}

        {!contacts.isLoading && contacts.data?.length === 0 && (
          <EmptyState
            icon={Users}
            title="No contacts found"
            description="Contacts discovered by the agent will appear here."
          />
        )}
      </div>

      {/* Outreach Modal */}
      <Modal
        open={!!outreachModal}
        onClose={() => setOutreachModal(null)}
        title={`Outreach to ${selectedContact?.name ?? ""}`}
      >
        <div className="space-y-3">
          <div>
            <label className="text-xs text-zinc-500 block mb-1">To</label>
            <p className="text-sm text-zinc-300">
              {selectedContact?.name} — {selectedContact?.email || "No email"}
            </p>
          </div>
          <div>
            <label className="text-xs text-zinc-500 block mb-1">Message</label>
            <textarea
              rows={6}
              className="w-full bg-zinc-950 border border-zinc-800 text-sm text-zinc-300 px-3 py-2 focus:outline-none focus:border-zinc-700 resize-none"
              value={outreachMsg}
              onChange={(e) => setOutreachMsg(e.target.value)}
              placeholder="Write your outreach message..."
            />
          </div>
          <button
            onClick={() =>
              outreachMut.mutate({
                contact_id: outreachModal!,
                type: "email",
                body: outreachMsg,
                status: "draft",
              })
            }
            disabled={!outreachMsg.trim()}
            className="text-sm font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed px-4 py-2 transition-colors"
          >
            Save Draft
          </button>
        </div>
      </Modal>
    </div>
  );
}
