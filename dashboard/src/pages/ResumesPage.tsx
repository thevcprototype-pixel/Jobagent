import { useState, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, Upload, Check, Trash2, ChevronDown } from "lucide-react";
import {
  fetchResumes,
  uploadResume,
  activateResume,
  deleteResume,
} from "@/api/client";
import EmptyState from "@/components/EmptyState";
import { formatDate } from "@/utils/datetime";

export default function ResumesPage() {
  const queryClient = useQueryClient();
  const [dragOver, setDragOver] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const resumes = useQuery({
    queryKey: ["resumes"],
    queryFn: fetchResumes,
  });

  const uploadMut = useMutation({
    mutationFn: uploadResume,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["resumes"] }),
  });

  const activateMut = useMutation({
    mutationFn: activateResume,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["resumes"] }),
  });

  const deleteMut = useMutation({
    mutationFn: deleteResume,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["resumes"] }),
  });

  const handleFiles = useCallback(
    (files: FileList | null) => {
      if (!files) return;
      for (const file of Array.from(files)) {
        if (file.type === "application/pdf") {
          uploadMut.mutate(file);
        }
      }
    },
    [uploadMut]
  );

  return (
    <div>
      <h1 className="text-lg font-semibold text-zinc-100 mb-6">Resumes</h1>

      {/* Upload Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`border-2 border-dashed mb-6 flex flex-col items-center justify-center py-12 cursor-pointer transition-colors ${
          dragOver
            ? "border-blue-500/50 bg-blue-500/5"
            : "border-zinc-800 hover:border-zinc-700"
        }`}
        onClick={() => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = ".pdf";
          input.onchange = (e) =>
            handleFiles((e.target as HTMLInputElement).files);
          input.click();
        }}
      >
        <Upload
          size={32}
          className={`mb-3 ${dragOver ? "text-blue-400" : "text-zinc-600"}`}
          strokeWidth={1.25}
        />
        <p className="text-sm text-zinc-400 mb-1">
          {uploadMut.isPending
            ? "Uploading..."
            : "Drop a PDF here or click to upload"}
        </p>
        <p className="text-xs text-zinc-600">PDF files only</p>
      </div>

      {/* Resume List */}
      <div className="space-y-3">
        {resumes.data?.map((resume) => (
          <div
            key={resume.id}
            className="bg-zinc-900 border border-zinc-800"
          >
            <div className="px-5 py-4 flex items-center justify-between">
              <div className="flex items-center gap-3 min-w-0">
                <FileText
                  size={18}
                  className="text-zinc-500 shrink-0"
                  strokeWidth={1.75}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm text-zinc-200 truncate">
                      {resume.filename}
                    </p>
                    {resume.is_active && (
                      <span className="inline-flex items-center gap-1 text-xs text-emerald-400">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-500">
                    {formatDate(resume.created_at)}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {!resume.is_active && (
                  <button
                    onClick={() => activateMut.mutate(resume.id)}
                    className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 px-2 py-1 border border-zinc-800 hover:border-zinc-700 transition-colors"
                  >
                    <Check size={12} />
                    Set Active
                  </button>
                )}
                <button
                  onClick={() =>
                    setExpandedId(
                      expandedId === resume.id ? null : resume.id
                    )
                  }
                  className="text-zinc-500 hover:text-zinc-300 px-2 py-1 transition-colors"
                >
                  <ChevronDown
                    size={14}
                    className={`transition-transform ${
                      expandedId === resume.id ? "rotate-180" : ""
                    }`}
                  />
                </button>
                <button
                  onClick={() => deleteMut.mutate(resume.id)}
                  className="text-zinc-600 hover:text-red-400 px-2 py-1 transition-colors"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>

            {expandedId === resume.id && (
              <div className="px-5 py-4 border-t border-zinc-800 bg-zinc-950">
                <p className="text-xs font-medium text-zinc-500 mb-2 uppercase tracking-wider">
                  Extracted Text
                </p>
                <pre className="text-xs text-zinc-400 whitespace-pre-wrap leading-relaxed max-h-64 overflow-y-auto font-sans">
                  {resume.raw_text || "No text extracted."}
                </pre>
              </div>
            )}
          </div>
        ))}
      </div>

      {!resumes.isLoading && resumes.data?.length === 0 && (
        <EmptyState
          icon={FileText}
          title="No resumes uploaded"
          description="Upload a PDF resume to get started. The agent will use it when applying to jobs."
        />
      )}
    </div>
  );
}
