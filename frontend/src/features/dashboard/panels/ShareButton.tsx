import { Link } from "lucide-react";
import Button from "@components/ui/Button";
import { showToast } from "@components/ui/toastStore";

// Figma "Top Bar" Share button: copies the page's URL, which holds the whole view
// (utils/search.ts), so whoever opens it sees the same dashboard.
export default function ShareButton() {
  const copy = async () => {
    // Undefined outside https and localhost (an insecure context).
    if (!navigator.clipboard) {
      showToast("error", "Couldn't copy the link");
      return;
    }
    try {
      await navigator.clipboard.writeText(window.location.href);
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
