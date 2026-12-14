// Shows marketers what Arabic players see (right-to-left lead form before the prize reveal).
export default function ArabicPreview() {
  return (
    <section aria-label="Arabic player preview">
      <div className="rtl" dir="rtl" lang="ar">
        <div>
          <h2>جاهز للاعبين بالعربي</h2>
          <p className="sub">كل لعبة تعمل من اليمين لليسار. هذا ما يراه اللاعب قبل الكشف عن جائزته.</p>
          <div className="row">
            <span className="tag">عربي</span>
            <span className="tag" lang="en" dir="ltr">English</span>
          </div>
        </div>
        <div className="form" aria-hidden="true">
          <h3>أدخل بياناتك لتكشف جائزتك</h3>
          <div className="f">الاسم</div>
          <div className="f">رقم الموبايل</div>
          <div className="ck"><span className="box on" />أوافق على الشروط وسياسة الخصوصية (مطلوب)</div>
          <div className="ck"><span className="box" />أرغب في تلقي العروض من العلامة التجارية (اختياري)</div>
          <span className="btn pri full">اكشف جائزتي</span>
        </div>
      </div>
    </section>
  );
}
