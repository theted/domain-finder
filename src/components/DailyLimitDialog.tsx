import { useEffect, useRef } from "react";

type Props = {
  open: boolean;
  onClose: () => void;
};

export const DailyLimitDialog = ({ open, onClose }: Props) => {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="saved-dialog limit-dialog"
      aria-labelledby="daily-limit-heading"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="limit-inner">
        <span className="limit-mark" aria-hidden="true">5</span>
        <h2 id="daily-limit-heading">That’s today’s free searches.</h2>
        <p>
          You’ve used the five name searches included for today. If you’re working on a specific project, we can help
          with a tailored search.
        </p>
        <div className="limit-actions">
          <a className="primary contact-link" href="https://sundbergsolutions.se">
            Contact us about a specific deal
          </a>
          <button type="button" className="text-button" onClick={onClose}>
            Back to domain finder
          </button>
        </div>
      </div>
    </dialog>
  );
};
