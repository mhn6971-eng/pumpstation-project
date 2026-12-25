import { APP_NAME, APP_SUBTITLE, ORG_NAME } from "@/lib/domain";

export type PrintHeaderProps = {
  reportNumber?: string;
  reportDate?: string;
  recipient?: string;
  subject?: string;
};

export default function PrintHeader({ reportNumber, reportDate, recipient, subject }: PrintHeaderProps) {
  return (
    <div className="print-letterhead">
      <header className="print-head">
        <div className="print-head-org">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="print-head-logo" src="/brand/logo.jpg" alt={ORG_NAME} />
          <div className="org">{ORG_NAME}</div>
          <div className="print-sub">{APP_NAME} — {APP_SUBTITLE}</div>
        </div>
        <div className="print-head-center">
          <div>امور بهره برداری و نگهداری</div>
          <div>طرح انتقال آب زاینده رود به کاشان</div>
          <div className="print-head-tunnel">پمپاژخانه زیر زمینی - تونل گلاب</div>
        </div>
        <div className="print-head-letter-meta">
          {(reportNumber || reportDate) && (
            <>
              <div><span>شماره :</span> <b>{reportNumber ?? "—"}</b></div>
              <div><span>تاریخ :</span> <b>{reportDate ?? "—"}</b></div>
            </>
          )}
        </div>
      </header>
      {(recipient || subject) && (
        <div className="print-letter-head">
          {recipient && <div><b>به :</b> <span>{recipient}</span></div>}
          {subject && <div><b>موضوع :</b> <span>{subject}</span></div>}
        </div>
      )}
    </div>
  );
}
