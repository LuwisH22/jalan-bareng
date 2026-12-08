import { Icon } from '../../ui/Icon';
import { Sheet } from '../../ui/Sheet';

/** What + Pengeluaran opens: exactly two ways in, the existing form or a receipt photo. */
export function AddExpenseSheet({
  open,
  onClose,
  onManual,
  onPhoto,
}: {
  open: boolean;
  onClose: () => void;
  onManual: () => void;
  onPhoto: () => void;
}) {
  return (
    <Sheet open={open} title="Tambah pengeluaran" onClose={onClose}>
      <div className="add-choices">
        <button type="button" className="add-choice" onClick={onManual}>
          <Icon name="wallet" size={24} />
          <span className="grow">
            <span className="add-choice-title">Isi manual</span>
            <span className="small muted">Ketik jumlah, pilih cara bagi.</span>
          </span>
        </button>
        <button type="button" className="add-choice" onClick={onPhoto}>
          <Icon name="camera" size={24} />
          <span className="grow">
            <span className="add-choice-title">Foto struk</span>
            <span className="small muted">Bagi per item dari foto struk.</span>
          </span>
        </button>
      </div>
    </Sheet>
  );
}
