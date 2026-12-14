import { Link } from "lucide-react";
import Button from "@components/ui/Button";
import { showToast } from "@components/ui/toastStore";
import { createGraphTabShare } from "@hooks/useGraphTabProfiles";
import { useGraphViews } from "@features/dashboard/state/graphViews";

// This page's URL with ?setup= naming a new frozen copy of the tabs, replacing any
// it already has. Edited as text so the rest stays as the router wrote it
// (URLSearchParams would re-encode the commas in ?laps=3,7).
async function shareUrl(): Promise<string> {
  const id = await createGraphTabShare(useGraphViews.getState().tabs);
  const url = new URL(window.location.href);
  const rest = url.search
    .slice(1)
    .split("&")
    .filter((param) => param && !param.startsWith("setup="));
  url.search = [...rest, `setup=${id}`].join("&");
  return url.toString();
}

// Figma "Top Bar" Share button: copies a link to the page, which holds the whole
// view (utils/search.ts), plus a frozen copy of the graph tabs. Whoever opens it
// sees the same dashboard, with the tabs as they were when it was shared, unsaved.
export default function ShareButton() {
  const copy = async () => {
    // Undefined outside https and localhost (an insecure context).
    if (!navigator.clipboard) {
      showToast("error", "Couldn't copy the link");
      return;
    }
    try {
      const url = shareUrl();
      if (typeof ClipboardItem !== "undefined") {
        // Handing the clipboard a promise keeps the click's permission while the
        // share is saved; Safari refuses a write that only starts afterwards.
        const blob = url.then((text) => new Blob([text], { type: "text/plain" }));
        await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      } else {
        await navigator.clipboard.writeText(await url);
      }
      showToast("success", "Link copied");
    } catch {
      showToast("error", "Couldn't copy the link");
    }
  };

  return (
    <Button variant="secondary" size="sm" onClick={copy}>
      <Link /> Share
    </Button>
  );
}
