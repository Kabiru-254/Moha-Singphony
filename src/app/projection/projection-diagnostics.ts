import { runTransaction } from 'firebase/database';

type DiagnosticRow = Record<string, unknown>;

type DiagnosticWindow = Window & {
  musifyProjectionReport?: DiagnosticRow[];
};

export function projectionDiagnosticsEnabled(): boolean {
  try {
    return (
      sessionStorage.getItem('musify:projection-timing') === '1'
    );
  } catch {
    return false;
  }
}

export function recordProjectionDiagnostic(
  revision: string,
  phase: string,
  details: DiagnosticRow,
): void {
  if (!projectionDiagnosticsEnabled()) return;

  try {
    const host = window as DiagnosticWindow;

    const row: DiagnosticRow = {
      time: new Date().toISOString(),
      page: location.pathname,
      revision,
      phase,
      visibility: document.visibilityState,
      ...details,
    };

    const previous = Array.isArray(host.musifyProjectionReport)
      ? host.musifyProjectionReport
      : [];

    // Bound the report so it cannot keep growing during a service.
    host.musifyProjectionReport = [
      ...previous.slice(-499),
      row,
    ];

    console.debug('[Musify projection]', row);
  } catch {
    // Diagnostics must never interrupt the service.
  }
}

function approximateKiB(value: unknown): number | null {
  try {
    const json = JSON.stringify(value);

    if (json === undefined) return null;

    return Math.round(
      (new TextEncoder().encode(json).byteLength / 1024) * 10,
    ) / 10;
  } catch {
    return null;
  }
}

export async function traceProjectionTransaction(
  revision: string,
  phase: 'live-transaction' | 'room-transaction',
  reference: Parameters<typeof runTransaction>[0],
  calculate: Parameters<typeof runTransaction>[1],
  options?: Parameters<typeof runTransaction>[2],
): ReturnType<typeof runTransaction> {
  if (!projectionDiagnosticsEnabled()) {
    return runTransaction(reference, calculate, options);
  }

  const startedAt = performance.now();

  let callbackRuns = 0;
  let nullInputs = 0;
  let abortedCalculations = 0;
  let calculationMs = 0;
  let lastProposal: unknown;
  let committed = false;
  let failure: string | null = null;

  try {
    const result = await runTransaction(
      reference,
      (current) => {
        callbackRuns++;

        if (current === null) {
          nullInputs++;
        }

        const calculationStartedAt = performance.now();

        try {
          lastProposal = calculate(current);

          if (lastProposal === undefined) {
            abortedCalculations++;
          }

          return lastProposal;
        } finally {
          calculationMs +=
            performance.now() - calculationStartedAt;
        }
      },
      options,
    );

    committed = result.committed;

    return result;
  } catch (error) {
    failure =
      error instanceof Error ? error.message : String(error);

    throw error;
  } finally {
    // Capture elapsed time before generating the diagnostic report.
    const elapsedMs = performance.now() - startedAt;

    recordProjectionDiagnostic(revision, phase, {
      elapsedMs: Math.round(elapsedMs),
      calculationMs: Math.round(calculationMs),
      callbackRuns,
      nullInputs,
      abortedCalculations,
      committed,
      proposalKiB: approximateKiB(lastProposal),
      failure,
    });
  }
}

/**
 * Call after applying an incoming live snapshot.
 * receivedAt must be captured before applying it.
 */
export function recordProjectionReceipt(
  revision: string | undefined,
  receivedAt: number,
  initialSnapshot: boolean,
): void {
  if (
    !revision ||
    initialSnapshot ||
    !projectionDiagnosticsEnabled()
  ) {
    return;
  }

  recordProjectionDiagnostic(revision, 'received-and-applied', {
    applyMs: Math.round(performance.now() - receivedAt),
  });

  if (document.visibilityState !== 'visible') {
    recordProjectionDiagnostic(revision, 'frame-check-skipped', {
      reason: 'Page is hidden',
    });

    return;
  }

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      recordProjectionDiagnostic(
        revision,
        'rendering-opportunity',
        {
          sinceReceiptMs: Math.round(
            performance.now() - receivedAt,
          ),
          visibleAtEnd:
            document.visibilityState === 'visible',
        },
      );
    });
  });
}
