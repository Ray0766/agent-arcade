export interface WorkshopPhotoClue {
  scope: string;
  residentId: string;
  targetId: string;
}

export interface WorkshopPhotoDelivery {
  active(): boolean;
  accept(photo: Blob): boolean;
}

/** One unshared photograph for the active local clue. Nothing survives a visit. */
export class WorkshopPhotoCommission {
  private request: { clue: WorkshopPhotoClue; photo: Blob | null } | null = null;

  get inProgress() { return this.request !== null; }

  issue(clue: WorkshopPhotoClue) {
    const current = this.request?.clue;
    if (current?.scope === clue.scope && current.residentId === clue.residentId && current.targetId === clue.targetId) return;
    this.request = { clue: { ...clue }, photo: null };
  }

  sync(scope: string | null, targetId: string | null) {
    const clue = this.request?.clue;
    if (clue && (clue.scope !== scope || clue.targetId !== targetId)) this.clear();
  }

  clear() { this.request = null; }

  captureFor(scope: string, targetId: string): WorkshopPhotoDelivery | undefined {
    const request = this.request;
    if (request?.clue.scope !== scope || request.clue.targetId !== targetId) return;
    const active = () => request === this.request;
    return {
      active,
      accept: photo => {
        if (!active() || photo.type !== 'image/png' || !photo.size) return false;
        request.photo = photo;
        return true;
      },
    };
  }

  canShow(scope: string, residentId: string) {
    const request = this.request;
    return !!request?.photo && request.clue.scope === scope && request.clue.residentId === residentId;
  }

  takeForResident(scope: string, residentId: string): Blob | null {
    if (!this.canShow(scope, residentId)) return null;
    const photo = this.request!.photo;
    this.clear();
    return photo;
  }
}

export const workshopPhotoCommission = new WorkshopPhotoCommission();
