import { useEffect } from "react";
import { ActivityFileUpload } from "./ActivityFileUpload";
import { ActivityList } from "./ActivityList";
import { useAppStatus } from "../AppStatus";
import { useAuth } from "../auth";
import { ManualActivityForm } from "./ManualActivityForm";
import { ManualActivityList } from "./ManualActivityList";
import { useActivityUpload } from "./useActivityUpload";
import { useNavigate } from "../navigation";
import { SubmitButton } from "../SubmitButton";
import { useTimeZone } from "../TimeZoneContext";
import { useActivityFeed } from "./useActivityFeed";
import { useManualActivities } from "./useManualActivities";
import { useStatuses } from "../useStatuses";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";

/**
 * The activities page: every imported activity, the manual activity log, and
 * the sync / re-analyse action.
 */
export function ActivitiesPage() {
  const auth = useAuth();
  const { setStatus } = useAppStatus();
  const navigate = useNavigate();
  const timeZone = useTimeZone();
  const statuses = useStatuses(auth);
  const feed = useActivityFeed(auth, timeZone);
  // Destructured so the effect below can depend on the callback itself; the
  // feed object is rebuilt on every render.
  const { loadAnalyses } = feed;
  const manual = useManualActivities(auth, timeZone, feed.loadCached);
  const upload = useActivityUpload(auth, timeZone, feed.loadAnalyses);

  useEffect(() => {
    setStatus("activities-page", feed.syncing ? "syncing" : null);
    return () => setStatus("activities-page", null);
  }, [feed.syncing, setStatus]);

  useEffect(() => {
    if (!auth.isAuthenticated) {
      return;
    }
    void loadAnalyses();
  }, [auth.isAuthenticated, loadAnalyses]);

  if (!auth.isAuthenticated) {
    return null;
  }

  // A refresh asks the coach to analyse new workouts when a model is set up.
  const syncLabel = feed.syncing
    ? statuses.llm?.configured
      ? "Coach is thinking…"
      : "Loading…"
    : statuses.llm?.configured
      ? "Refresh & re-analyze"
      : "Refresh activities";
  // An open confirmation shows the manual-activity error inside itself, so the
  // page does not announce the same failure twice.
  const errorMessage =
    (manual.pendingDelete === null ? manual.error : null) ??
    feed.error ??
    statuses.error;

  return (
    <section className="flex w-full flex-col gap-4 text-left">
      {errorMessage && (
        <p className="text-destructive">Error: {errorMessage}</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 className="text-2xl font-semibold">Activities</h2>
          <p className="text-base text-muted-foreground">
            Every imported activity, plus anything you record manually.
          </p>
        </div>
        <SubmitButton
          type="button"
          busy={feed.syncing}
          variant="primary"
          size="md"
          onClick={() =>
            void feed.loadAnalyses(statuses.llm?.configured ?? false)
          }
        >
          {syncLabel}
        </SubmitButton>
      </div>

      {!statuses.loading &&
        (!statuses.garmin?.connected || !statuses.llm?.configured) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-muted p-3 text-base">
            <span className="text-muted-foreground">
              {!statuses.garmin?.connected
                ? statuses.garmin?.available === false
                  ? "Garmin connection is not available in this environment. Activities arrive from synthetic data or manual entries."
                  : "Connect Garmin in Settings to import activities."
                : "Add an OpenRouter key in Settings to get coach analyses."}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => navigate("settings")}
            >
              Open settings
            </Button>
          </div>
        )}

      <ActivityFileUpload
        uploading={upload.uploading}
        error={upload.error}
        result={upload.result}
        onFiles={(files) => void upload.upload(files)}
      />

      <ManualActivityForm
        editing={manual.editing !== null}
        startDate={manual.startDate}
        details={manual.details}
        saving={manual.saving}
        llmConfigured={statuses.llm?.configured ?? false}
        onStartDateChange={manual.setStartDate}
        onDetailsChange={manual.setDetails}
        onSubmit={(event) => void manual.submit(event)}
        onCancel={manual.cancelEdit}
      />

      <ManualActivityList
        activities={manual.activities}
        onEdit={manual.edit}
        onDelete={manual.requestDelete}
      />

      {manual.pendingDelete && (
        <ConfirmDialog
          title="Delete this manual activity?"
          description={`Delete the manual activity from ${manual.pendingDelete.startDate}? The coach no longer counts it as training and the plan is revised.`}
          confirmLabel="Delete"
          busyLabel="Deleting…"
          busy={manual.deleting}
          error={manual.error}
          onConfirm={() => void manual.confirmDelete()}
          onCancel={manual.cancelDelete}
        />
      )}

      {feed.syncing && (
        <p className="text-base text-muted-foreground" aria-live="polite">
          {statuses.llm?.configured
            ? "Loading activities and asking the coach to analyse your workouts…"
            : "Loading activities…"}
        </p>
      )}

      <ActivityList
        activities={feed.data?.activities ?? []}
        emptyMessage={
          !feed.syncing && feed.data ? "No synced activities yet." : undefined
        }
        onSubmitComment={feed.submitComment}
        onDelete={feed.deleteActivity}
      />
    </section>
  );
}
