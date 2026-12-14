import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, ChevronDown, Pencil, Plus, Save, Trash2, UserRound } from "lucide-react";
import { ApiError } from "@api/client";
import Button from "@components/ui/Button";
import Input from "@components/ui/Input";
import Menu, { MenuItem, MenuSeparator } from "@components/ui/Menu";
import Modal, { ModalClose } from "@components/ui/Modal";
import { showToast } from "@components/ui/toastStore";
import { useGraphTabProfileMutations, useGraphTabProfiles } from "@hooks/useGraphTabProfiles";
import { PROFILE_NAME_MAX_LENGTH } from "@schemas/graphTab.schema";
import { describeError } from "@utils/describeError";
import { useGraphViews } from "@features/dashboard/state/graphViews";
import {
  forgetProfile,
  useGraphTabsSync,
  useSwitchProfile,
} from "@features/dashboard/state/useGraphTabsSync";
import styles from "./ProfileMenu.module.css";

const hasStatus = (error: unknown, status: number) =>
  error instanceof ApiError && error.status === status;

// What the name form in the menu does. "create" saves the open tabs as a new
// profile: "Save as profile…" for an unsaved setup, "New profile…" (a copy) for a
// profile.
type Naming = "create" | "rename";

// The dashboard's profile picker, in the top bar: the open profile's name, or
// "Unsaved setup", opening a list of every profile plus create, rename and delete.
// Naming happens in the menu itself; only deleting asks in a dialog. Anyone can
// open and edit any profile; the choice is remembered in this browser.
export default function ProfileMenu() {
  // Starts loading the setup even while the run (and so the chart panel) loads.
  const { isLoading } = useGraphTabsSync();
  const profile = useGraphViews((state) => state.profile);
  const switchProfile = useSwitchProfile();
  const [menuOpen, setMenuOpen] = useState(false);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [deleting, setDeleting] = useState(false);

  const onOpenChange = (next: boolean) => {
    setMenuOpen(next);
    // Closing (Escape, clicking away) drops a half-typed name.
    if (!next) setNaming(null);
  };

  const open = async (id: number | null) => {
    try {
      await switchProfile(id);
    } catch (error) {
      showToast(
        "error",
        hasStatus(error, 404) ? "That profile was deleted." : describeError(error),
      );
    }
  };

  // Shows the name form in place of the list, keeping the menu open.
  const startNaming = (mode: Naming) => (event: Event) => {
    event.preventDefault();
    setNaming(mode);
  };

  return (
    <>
      <Menu
        open={menuOpen}
        onOpenChange={onOpenChange}
        trigger={
          <Button variant="secondary" size="sm" disabled={isLoading} className={styles.trigger}>
            <UserRound />
            <span className={styles.name}>{profile?.name ?? "Unsaved setup"}</span>
            <ChevronDown />
          </Button>
        }
        // The delete dialog keeps focus instead of the trigger.
        onCloseAutoFocus={(event) => deleting && event.preventDefault()}
      >
        {naming ? (
          <NameForm
            mode={naming}
            onCancel={() => setNaming(null)}
            onDone={() => onOpenChange(false)}
          />
        ) : (
          <>
            <ProfileItems activeId={profile?.id ?? null} onOpen={open} />
            <MenuSeparator />
            {profile ? (
              <>
                <MenuItem icon={<Plus />} onSelect={startNaming("create")}>
                  New profile…
                </MenuItem>
                <MenuItem icon={<Pencil />} onSelect={startNaming("rename")}>
                  Rename…
                </MenuItem>
                <MenuItem icon={<Trash2 />} danger onSelect={() => setDeleting(true)}>
                  Delete
                </MenuItem>
              </>
            ) : (
              <MenuItem icon={<Save />} onSelect={startNaming("create")}>
                Save as profile…
              </MenuItem>
            )}
          </>
        )}
      </Menu>
      {deleting && profile && <DeleteDialog profile={profile} onClose={() => setDeleting(false)} />}
    </>
  );
}

// The menu's list: an unsaved setup, then every profile. Rendered only while the
// menu shows it, so each opening refetches the list.
function ProfileItems({
  activeId,
  onOpen,
}: {
  activeId: number | null;
  onOpen: (id: number | null) => void;
}) {
  const { profiles, profilesIsLoading, profilesError } = useGraphTabProfiles();
  const mark = (active: boolean) => (active ? <Check /> : <span className={styles.noMark} />);

  return (
    <>
      <MenuItem icon={mark(activeId === null)} onSelect={() => onOpen(null)}>
        No profile (unsaved)
      </MenuItem>
      {profilesIsLoading && <MenuItem disabled>Loading profiles…</MenuItem>}
      {profilesError && <MenuItem disabled>Couldn't load profiles</MenuItem>}
      {profiles?.map((item) => (
        <MenuItem
          key={item.id}
          icon={mark(item.id === activeId)}
          onSelect={() => item.id !== activeId && onOpen(item.id)}
        >
          <span className={styles.name}>{item.name}</span>
        </MenuItem>
      ))}
    </>
  );
}

// Names a new profile (made from the open tabs, then opened) or renames the open
// one, inside the menu. Enter saves, Cancel goes back to the list, Escape closes
// the menu. A name another profile has, ignoring case, is shown under the field.
function NameForm({
  mode,
  onCancel,
  onDone,
}: {
  mode: Naming;
  onCancel: () => void;
  onDone: () => void;
}) {
  const profile = useGraphViews((state) => state.profile);
  const setProfileName = useGraphViews((state) => state.setProfileName);
  const switchProfile = useSwitchProfile();
  const { createProfile, renameProfile, isSaving } = useGraphTabProfileMutations();
  const [name, setName] = useState(mode === "rename" ? (profile?.name ?? "") : "");
  const [error, setError] = useState<string>();
  const inputRef = useRef<HTMLInputElement>(null);

  // The menu item that opened the form had focus; hand it to the field.
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const label = mode === "rename" ? "Rename profile" : profile ? "New profile" : "Save as profile";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError("Enter a name.");
    try {
      if (mode === "rename" && profile) {
        const renamed = await renameProfile({ id: profile.id, name: trimmed });
        setProfileName(renamed.name);
        showToast("success", `Renamed to “${renamed.name}”`);
      } else {
        const tabs = useGraphViews.getState().tabs;
        const created = await createProfile({ name: trimmed, tabs });
        await switchProfile(created.id);
        showToast("success", `Saved as “${created.name}”`);
      }
      onDone();
    } catch (err) {
      if (hasStatus(err, 409)) setError(`A profile named “${trimmed}” already exists.`);
      else showToast("error", describeError(err));
    }
  };

  return (
    <form
      className={styles.form}
      onSubmit={submit}
      // Keeps the menu's own keys (typeahead, arrows, Tab trapping) out of the
      // form, so typing and tabbing work. Escape still reaches the menu and closes it.
      onKeyDown={(event) => event.key !== "Escape" && event.stopPropagation()}
    >
      <Input
        ref={inputRef}
        label={label}
        placeholder="Profile name"
        value={name}
        maxLength={PROFILE_NAME_MAX_LENGTH}
        error={error}
        onChange={(event) => {
          setName(event.target.value);
          setError(undefined);
        }}
      />
      <div className={styles.formActions}>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={isSaving}>
          {mode === "rename" ? "Rename" : "Save"}
        </Button>
      </div>
    </form>
  );
}

// Confirms deleting the open profile. Its tabs stay on screen, unsaved.
function DeleteDialog({
  profile,
  onClose,
}: {
  profile: { id: number; name: string };
  onClose: () => void;
}) {
  const { deleteProfile, isSaving } = useGraphTabProfileMutations();

  const confirm = async () => {
    try {
      await deleteProfile(profile.id);
    } catch (err) {
      // Already deleted by someone else: the outcome is the same.
      if (!hasStatus(err, 404)) return showToast("error", describeError(err));
    }
    forgetProfile();
    showToast("success", `Deleted “${profile.name}”. Your tabs are now unsaved.`);
    onClose();
  };

  return (
    <Modal
      title="Delete profile"
      open
      onOpenChange={(next) => !next && onClose()}
      footer={
        <>
          <ModalClose>
            <Button variant="ghost">Cancel</Button>
          </ModalClose>
          <Button variant="danger" onClick={confirm} disabled={isSaving}>
            Delete
          </Button>
        </>
      }
    >
      Delete “{profile.name}” for everyone? Anyone with it open keeps their tabs, unsaved.
    </Modal>
  );
}
