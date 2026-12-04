import React, { useRef, useState, useEffect, useCallback } from 'react';
import Editor, { OnMount } from '@monaco-editor/react';
import { Code2, Copy, Upload, Download, ChevronLeft, ChevronRight, Share2, X, Check } from 'lucide-react';

interface CodeEditorProps {
  code: string;
  onChange: (value: string | undefined) => void;
  isExpanded: boolean;
  onToggleExpand: () => void;
}

export default function CodeEditor({ code, onChange, isExpanded, onToggleExpand }: CodeEditorProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showShareOptionModal, setShowShareOptionModal] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [isSharing, setIsSharing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedHtml, setCopiedHtml] = useState(false);
  const [existingShareId, setExistingShareId] = useState<string | null>(null);
  const copyHtmlTimerRef = useRef<number | null>(null);

  const handleCopyHtml = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedHtml(true);
      if (copyHtmlTimerRef.current) {
        window.clearTimeout(copyHtmlTimerRef.current);
      }
      copyHtmlTimerRef.current = window.setTimeout(() => {
        setCopiedHtml(false);
        copyHtmlTimerRef.current = null;
      }, 2000);
    } catch (error) {
      console.error('Failed to copy HTML:', error);
      alert('Failed to copy HTML to clipboard');
    }
  }, [code]);

  // Keyboard shortcut: Alt+Shift+C copies the full HTML document
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        void handleCopyHtml();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (copyHtmlTimerRef.current) {
        window.clearTimeout(copyHtmlTimerRef.current);
      }
    };
  }, [handleCopyHtml]);

  const handleEditorChange = (value: string | undefined) => {
    onChange(value);
  };

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      // Check if it's an HTML file
      if (file.type === 'text/html' || file.name.endsWith('.html') || file.name.endsWith('.htm')) {
        const reader = new FileReader();
        reader.onload = (e) => {
          const content = e.target?.result as string;
          onChange(content);
        };
        reader.readAsText(file);
      } else {
        alert('Please upload an HTML file (.html or .htm)');
      }
    }
    // Reset the input so the same file can be uploaded again if needed
    if (event.target) {
      event.target.value = '';
    }
  };

  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  const handleDownload = () => {
    const blob = new Blob([code], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `page-${Date.now()}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleShare = async () => {
    // Check if there's already a share ID in the URL
    const params = new URLSearchParams(window.location.search);
    const shareId = params.get('share');

    if (shareId) {
      // Show option modal if share link already exists
      setExistingShareId(shareId);
      setShowShareOptionModal(true);
    } else {
      // Create new link directly if no share param exists
      await createNewShareLink();
    }
  };

  const createNewShareLink = async () => {
    setIsSharing(true);
    try {
      const response = await fetch('/api/share', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code }),
      });

      if (response.ok) {
        const data = await response.json();
        setShareUrl(data.shareUrl);
        setShowShareModal(true);
        // Update URL without reloading the page
        window.history.pushState({}, '', `?share=${data.id}`);
      } else {
        alert('Failed to create share link');
      }
    } catch (error) {
      console.error('Error sharing code:', error);
      alert('Failed to create share link');
    } finally {
      setIsSharing(false);
    }
  };

  const updateExistingShareLink = async () => {
    if (!existingShareId) return;
    
    setIsSharing(true);
    setShowShareOptionModal(false);
    try {
      const response = await fetch(`/api/share/${existingShareId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ code }),
      });

      if (response.ok) {
        const data = await response.json();
        setShareUrl(data.shareUrl);
        setShowShareModal(true);
      } else {
        alert('Failed to update share link');
      }
    } catch (error) {
      console.error('Error updating shared code:', error);
      alert('Failed to update share link');
    } finally {
      setIsSharing(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error('Failed to copy:', error);
      alert('Failed to copy to clipboard');
    }
  };

  const handleCloseModal = () => {
    setShowShareModal(false);
    setCopied(false);
  };

  const handleCloseOptionModal = () => {
    setShowShareOptionModal(false);
    setExistingShareId(null);
  };

  const handleEditorDidMount: OnMount = (editor, monaco) => {
      // Configure editor settings if needed
      monaco.editor.defineTheme('my-theme', {
          base: 'vs',
          inherit: true,
          rules: [],
          colors: {
              'editor.background': '#fafafa',
          }
      });
      monaco.editor.setTheme('my-theme');
      editor.updateOptions({
        minimap: { enabled: false },
        wordWrap: 'on',
        padding: { top: 16, bottom: 16 },
        fontSize: 14,
        lineHeight: 22,
        fontFamily: "'Consolas', 'Monaco', 'Courier New', monospace",
      });
  };

  // Share Option Modal (choose between save or create new)
  const shareOptionModal = showShareOptionModal && (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={handleCloseOptionModal}>
      <div className="bg-white rounded-xl shadow-2xl p-6 max-w-md w-full mx-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-slate-900">Share Options</h3>
          <button
            onClick={handleCloseOptionModal}
            className="p-1 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5 text-slate-500" />
          </button>
        </div>
        <p className="text-sm text-slate-600 mb-6">
          This page already has a share link. What would you like to do?
        </p>
        <div className="space-y-3">
          <button
            onClick={updateExistingShareLink}
            disabled={isSharing}
            className="w-full px-4 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors flex items-center justify-center gap-2 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Share2 className="w-4 h-4" />
            Save to Existing Link
          </button>
          <button
            onClick={async () => {
              setShowShareOptionModal(false);
              await createNewShareLink();
            }}
            disabled={isSharing}
            className="w-full px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors flex items-center justify-center gap-2 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Share2 className="w-4 h-4" />
            Create New Link
          </button>
        </div>
        <p className="text-xs text-slate-500 mt-4">
          Saving to existing link will update the current share link with your latest changes.
        </p>
      </div>
    </div>
  );

  // Share Modal (rendered for both views)
  const shareModal = showShareModal && (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" onClick={handleCloseModal}>
      <div className="bg-white rounded-xl shadow-2xl p-6 max-w-md w-full mx-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-slate-900">Share Your Code</h3>
          <button
            onClick={handleCloseModal}
            className="p-1 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5 text-slate-500" />
          </button>
        </div>
        <p className="text-sm text-slate-600 mb-4">
          Anyone with this link can view and edit this HTML code:
        </p>
        <div className="flex items-center gap-2 mb-4">
          <input
            type="text"
            value={shareUrl}
            readOnly
            className="flex-1 px-3 py-2 border border-slate-300 rounded-lg bg-slate-50 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            onClick={handleCopyUrl}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors flex items-center gap-2 text-sm font-medium"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4" />
                Copied!
              </>
            ) : (
              <>
                <Share2 className="w-4 h-4" />
                Copy
              </>
            )}
          </button>
        </div>
        <p className="text-xs text-slate-500">
          This link will remain active and accessible to anyone who has it.
        </p>
      </div>
    </div>
  );

  // Collapsed view
  if (!isExpanded) {
    return (
      <>
        {shareOptionModal}
        {shareModal}
      {/* Mobile: Horizontal Bar / Desktop: Vertical Bar */}
      <div className="h-full w-full flex md:flex-col border-b md:border-b-0 md:border-r border-slate-200/50 bg-linear-to-r md:bg-linear-to-b from-blue-600 via-cyan-600 to-teal-600">
        <div className="flex md:flex-col items-center gap-2 md:gap-4 px-3 py-2 md:px-0 md:pt-3 md:pb-6 w-full md:w-auto justify-center">
          <button
            onClick={onToggleExpand}
            className="p-2 bg-white/10 hover:bg-white/20 rounded-lg transition-all backdrop-blur-sm"
            title="Open HTML Editor"
          >
            <Code2 className="w-4 h-4 text-white" />
          </button>
          <div className="h-px w-4 md:h-8 md:w-px bg-white/20"></div>
          <button
            onClick={() => void handleCopyHtml()}
            className="p-2 hover:bg-white/20 rounded-lg transition-all backdrop-blur-sm"
            title={copiedHtml ? 'Copied HTML!' : 'Copy HTML (Alt+Shift+C)'}
            aria-label="Copy HTML"
          >
            {copiedHtml ? (
              <Check className="w-4 h-4 text-emerald-200" />
            ) : (
              <Copy className="w-4 h-4 text-white" />
            )}
          </button>
          <button
            onClick={handleUploadClick}
            className="p-2 hover:bg-white/20 rounded-lg transition-all backdrop-blur-sm"
            title="Upload HTML"
          >
            <Upload className="w-4 h-4 text-white" />
          </button>
          <button
            onClick={handleDownload}
            className="p-2 hover:bg-white/20 rounded-lg transition-all backdrop-blur-sm"
            title="Download HTML"
          >
            <Download className="w-4 h-4 text-white" />
          </button>
          <div className="h-px w-4 md:h-8 md:w-px bg-white/20"></div>
          <button
            onClick={handleShare}
            disabled={isSharing}
            className="p-2 hover:bg-white/20 rounded-lg transition-all backdrop-blur-sm disabled:opacity-50"
            title="Share Code"
          >
            <Share2 className="w-4 h-4 text-white" />
          </button>
          <div className="h-px w-4 md:h-8 md:w-px bg-white/20"></div>
          <button
            onClick={onToggleExpand}
            className="p-2 hover:bg-white/20 rounded-lg transition-all backdrop-blur-sm"
            title="Expand Editor"
          >
            <ChevronRight className="w-4 h-4 text-white" />
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".html,.htm,text/html"
          onChange={handleFileUpload}
          className="hidden"
        />
      </div>
      </>
    );
  }

  // Expanded view
  return (
    <>
      {shareOptionModal}
      {shareModal}
    <div className="h-full flex flex-col border-r border-slate-200/50">
        <div className="h-14 px-4 bg-linear-to-r from-blue-600 via-cyan-600 to-teal-600 border-b border-blue-500/20 flex items-center justify-between shadow-lg backdrop-blur-sm">
            <div className="flex items-center gap-2">
              <button
                onClick={onToggleExpand}
                className="p-1.5 bg-white/20 hover:bg-white/30 rounded-lg backdrop-blur-sm transition-all cursor-pointer"
                title="Close Editor"
              >
                <Code2 className="w-4 h-4 text-white" />
              </button>
              <span className="text-sm font-semibold text-white tracking-wide">HTML Editor</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                onClick={() => void handleCopyHtml()}
                className="px-2.5 py-1.5 hover:bg-white/20 rounded-lg transition-all group backdrop-blur-sm flex items-center gap-1.5"
                title={copiedHtml ? 'Copied HTML!' : 'Copy HTML (Alt+Shift+C)'}
                aria-label="Copy HTML"
              >
                {copiedHtml ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-200" />
                    <span className="text-xs font-medium text-emerald-100">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4 text-white" />
                    <span className="text-xs font-medium text-white/95 hidden sm:inline">Copy HTML</span>
                  </>
                )}
              </button>
              <button
                onClick={handleUploadClick}
                className="p-2 hover:bg-white/20 rounded-lg transition-all group backdrop-blur-sm"
                title="Upload HTML File"
              >
                <Upload className="w-4 h-4 text-white" />
              </button>
              <button
                onClick={handleDownload}
                className="p-2 hover:bg-white/20 rounded-lg transition-all group backdrop-blur-sm"
                title="Download HTML"
              >
                <Download className="w-4 h-4 text-white" />
              </button>
              <button
                onClick={handleShare}
                disabled={isSharing}
                className="p-2 hover:bg-white/20 rounded-lg transition-all group backdrop-blur-sm disabled:opacity-50"
                title="Share Code"
              >
                <Share2 className="w-4 h-4 text-white" />
              </button>
              <button
                onClick={onToggleExpand}
                className="p-2 hover:bg-white/20 rounded-lg transition-all group backdrop-blur-sm"
                title="Close Editor"
              >
                <ChevronLeft className="w-4 h-4 text-white" />
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".html,.htm,text/html"
              onChange={handleFileUpload}
              className="hidden"
            />
        </div>
        <div className="flex-1 relative bg-slate-50">
             <Editor
                height="100%"
                defaultLanguage="html"
                value={code}
                onChange={handleEditorChange}
                onMount={handleEditorDidMount}
                options={{
                    fontSize: 14,
                    formatOnType: true,
                    formatOnPaste: true,
                }}
            />
        </div>
    </div>
    </>
  );
}

