import { useState } from "react";
import { Download, Share2 } from "lucide-react";
import { fileNameFor } from "../lib/chartExport";
import { shareFile } from "../lib/reference";

export default function SaveChart({ title, serialize }: { title: string; serialize: () => string }) {
  const [message, setMessage] = useState("");
  const [offerText, setOfferText] = useState(false);
  const [manual, setManual] = useState(false);
  const name = fileNameFor(title);
  const download = () => {
    try {
      const file = new Blob([serialize()], { type: "application/vnd.recordare.musicxml+xml" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      setMessage("Check Downloads. If no file appears, try Save / Share.");
    } catch {
      setMessage("Download failed. Try Save / Share or copy the XML.");
    }
  };
  const share = async (asText = false) => {
    try {
      const xml = serialize();
      const file = asText ? new File([xml], name + ".txt", { type: "text/plain" })
        : shareFile(xml, name, f => !!navigator.canShare?.({ files: [f] }));
      setOfferText(false);
      if (!file || !navigator.share) {
        const text = new File([xml], name + ".txt", { type: "text/plain" });
        if (navigator.share && navigator.canShare?.({ files: [text] })) {
          setOfferText(true);
          setMessage("This browser can share a text copy. In Files, remove the final .txt to open it as MusicXML.");
        } else setMessage("File sharing is unavailable here. Try Download or copy the XML below.");
        return;
      }
      await navigator.share({ files: [file] });
      setMessage(asText ? "Remove the final .txt in Files to open it as MusicXML."
        : "Check your chosen destination for " + file.name + ".");
    } catch (error) {
      setMessage(error instanceof Error && error.name === "AbortError"
        ? "Sharing canceled. Your edits are still here."
        : "The share sheet couldn’t open. Try Download or copy the XML below.");
    }
  };
  return <>
    <button onClick={() => share()}><Share2 size={15} /> Save / Share</button>
    <button onClick={download}><Download size={15} /> Download</button>
    {message && <div className="score-save" role="status">
      {message} {offerText && <button onClick={() => share(true)}>Share text copy</button>} <button onClick={async () => {
        try {
          await navigator.clipboard.writeText(serialize());
          setMessage("Copied the score. Save it as plain text with the .musicxml extension.");
        } catch {
          setManual(true);
        }
      }}>Copy XML</button>
      <button onClick={() => { setMessage(""); setManual(false); setOfferText(false); }}>Dismiss</button>
      {manual && <textarea aria-label="MusicXML to copy" readOnly value={serialize()} onFocus={e => e.target.select()} />}
    </div>}
  </>;
}
