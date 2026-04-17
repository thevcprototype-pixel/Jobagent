import { useState, useEffect, useRef, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { fetchProfileDoc, updateProfileDoc } from "@/api/client";

export default function ProfilePage() {
  const queryClient = useQueryClient();
  const [content, setContent] = useState("");
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const doc = useQuery({
    queryKey: ["profileDoc"],
    queryFn: fetchProfileDoc,
  });

  const saveMut = useMutation({
    mutationFn: (text: string) => updateProfileDoc(text),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["profileDoc"] });
      setLastSaved(new Date().toLocaleTimeString());
    },
  });

  useEffect(() => {
    if (doc.data?.content != null) {
      setContent(doc.data.content);
    }
  }, [doc.data?.content]);

  const debouncedSave = useCallback(
    (text: string) => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        saveMut.mutate(text);
      }, 2000);
    },
    [saveMut]
  );

  function handleChange(text: string) {
    setContent(text);
    debouncedSave(text);
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-lg font-semibold text-zinc-100">Profile</h1>
        <div className="flex items-center gap-3">
          {lastSaved && (
            <span className="flex items-center gap-1 text-xs text-zinc-500">
              <Check size={12} className="text-emerald-500" />
              Saved at {lastSaved}
            </span>
          )}
          <button
            onClick={() => saveMut.mutate(content)}
            disabled={saveMut.isPending}
            className="text-sm font-medium text-zinc-100 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 px-4 py-2 transition-colors"
          >
            Save
          </button>
        </div>
      </div>

      <p className="text-xs text-zinc-500 mb-4 max-w-2xl leading-relaxed">
        Describe your skills, experience, education, and job preferences here.
        The agent references this document when searching for jobs, tailoring
        your resume, and writing outreach messages. Write in whatever format is
        comfortable — bullet points, paragraphs, or structured sections.
      </p>

      <textarea
        value={content}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={() => {
          if (timerRef.current) clearTimeout(timerRef.current);
          saveMut.mutate(content);
        }}
        placeholder={`Example:\n\n## Summary\nSoftware engineer with 5 years of experience in full-stack development.\n\n## Technical Skills\n- Languages: TypeScript, Python, Go\n- Frontend: React, Next.js\n- Backend: Node.js, PostgreSQL\n- Cloud: AWS, Docker\n\n## Preferences\n- Looking for: Senior Software Engineer or Staff Engineer roles\n- Location: [Your City, Country] (remote preferred)\n- Salary: [Your target]\n- Interested in: fintech, developer tools, SaaS\n- Avoid: crypto, defense contractors`}
        className="flex-1 min-h-[400px] bg-zinc-900 border border-zinc-800 text-sm text-zinc-200 placeholder-zinc-700 px-5 py-4 focus:outline-none focus:border-zinc-700 resize-none leading-relaxed font-mono"
      />
    </div>
  );
}
