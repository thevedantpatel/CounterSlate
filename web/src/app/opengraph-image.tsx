import { ImageResponse } from 'next/og';

export const runtime = 'edge';
export const alt = 'CounterSlate — Orders, Stock & Accounts for Indian Building-Material Distributors';
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = 'image/png';

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#FAF9F6',
          padding: '64px 72px',
          border: '14px solid #111827',
          fontFamily: 'sans-serif',
        }}
      >
        {/* Top Brand Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            width: '100%',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div
              style={{
                width: '48px',
                height: '48px',
                borderRadius: '12px',
                backgroundColor: '#111827',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#FAF9F6',
                fontSize: '26px',
                fontWeight: 800,
              }}
            >
              CS
            </div>
            <span
              style={{
                fontSize: '30px',
                fontWeight: 800,
                color: '#111827',
                letterSpacing: '-0.02em',
              }}
            >
              CounterSlate
            </span>
          </div>
          <div
            style={{
              fontSize: '18px',
              fontWeight: 700,
              color: '#C85A32',
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
              backgroundColor: '#FBF1EC',
              padding: '10px 20px',
              borderRadius: '999px',
              border: '1px solid #F0D2C5',
            }}
          >
            Tiles · Plywood · Sanitary · Hardware
          </div>
        </div>

        {/* Center Headline */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', maxWidth: '960px' }}>
          <div
            style={{
              fontSize: '64px',
              fontWeight: 800,
              lineHeight: 1.06,
              letterSpacing: '-0.03em',
              color: '#111827',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <span>Your counter runs on WhatsApp,</span>
            <span>
              cash &amp; trust.{' '}
              <span style={{ color: '#C85A32' }}>Your software should too.</span>
            </span>
          </div>
          <div
            style={{
              fontSize: '24px',
              lineHeight: 1.4,
              color: '#5C6470',
              maxWidth: '880px',
            }}
          >
            15-sec Hinglish WhatsApp orders · 2-copy A4 Delivery Challans · Dual-Book Khata · Evening
            Galla · Tally Prime XML v2
          </div>
        </div>

        {/* Bottom Metrics Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderTop: '2px solid #E7E4DC',
            paddingTop: '26px',
            width: '100%',
          }}
        >
          <div style={{ display: 'flex', gap: '48px' }}>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: '28px', fontWeight: 800, color: '#111827' }}>15 sec</span>
              <span style={{ fontSize: '16px', color: '#5C6470' }}>WhatsApp to locked A4 DC</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: '28px', fontWeight: 800, color: '#111827' }}>Zero ₹ Leak</span>
              <span style={{ fontSize: '16px', color: '#5C6470' }}>Godown Boy privacy lock</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: '28px', fontWeight: 800, color: '#111827' }}>GST + E-Way</span>
              <span style={{ fontSize: '16px', color: '#5C6470' }}>1-click Tally XML &amp; JSON</span>
            </div>
          </div>
          <div
            style={{
              fontSize: '22px',
              fontWeight: 700,
              color: '#111827',
            }}
          >
            counterslate.in
          </div>
        </div>
      </div>
    ),
    {
      ...size,
    }
  );
}
