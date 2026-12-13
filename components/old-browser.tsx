// UBEC296 (client, December 2026: "some can't visit the site due to old browsers"). The app needs at least Chrome or
// Edge 109, Firefox 115 or Safari 15.4 (vite.config.ts `legacyTargets`): older browsers cannot read its CSS (cascade
// layers) or scripts, and used to get a blank or broken page. This notice is plain HTML with inline styles and an ES5
// check that runs before the app's scripts, so it shows even where nothing else works.

const check = `(function(){try{var ok=typeof Array.prototype.at==='function'&&typeof window.structuredClone==='function'&&typeof window.CSSLayerBlockRule!=='undefined'&&typeof Object.hasOwn==='function';if(!ok){document.getElementById('old-browser').style.display='block';}}catch(e){document.getElementById('old-browser').style.display='block';}})();`;

const box = { display: 'none', position: 'fixed', inset: 0, zIndex: 2147483647, overflow: 'auto', padding: '48px 20px', background: '#F4F2EE', color: '#1f2a24', font: '16px/1.5 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', textAlign: 'center' } as const;
const card = { maxWidth: 520, margin: '0 auto', padding: '32px 28px', background: '#fff', border: '1px solid #e0dfdc', borderRadius: 16 } as const;

export function OldBrowserNotice() {
  return <>
    <div id="old-browser" role="alert" style={box} suppressHydrationWarning>
      <div style={card}>
        <p style={{ margin: '0 0 8px', fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#00473e', fontWeight: 600 }}>BEAPMS Portal</p>
        <h1 style={{ margin: '0 0 12px', fontSize: 24, lineHeight: 1.25 }}>Your browser is too old for BEAPMS</h1>
        <p style={{ margin: '0 0 12px' }}>Update Google Chrome, Microsoft Edge or Firefox, then open this page again.</p>
        <p style={{ margin: 0, color: '#5c6560', fontSize: 15 }}>On Windows 7 or 8, install Chrome 109 or Firefox 115 ESR. On an iPhone or iPad, update to iOS 15.4 or later. On an Android phone, update Chrome from the Play Store.</p>
      </div>
    </div>
    <script dangerouslySetInnerHTML={{ __html: check }} />
  </>;
}
