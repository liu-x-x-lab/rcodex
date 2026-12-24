// 从品牌图鉴按稳定 ID 提取雕刻路径，解锁文案和进度由服务端提供。
export const motifs = {
milestone_first_spark: {material:"common", tint:undefined, face: <>
          <g className="rcb-detail-lg" opacity="0.32" stroke="#D4D8E0" strokeWidth="1.1" strokeLinecap="round">
            <line x1="40" y1="40" x2="46" y2="46"/><line x1="80" y1="40" x2="74" y2="46"/>
            <line x1="40" y1="80" x2="46" y2="74"/><line x1="80" y1="80" x2="74" y2="74"/>
          </g>
          <g transform="translate(0,2.2)" opacity="0.45">
            <path d="M60 28L66.8 53.2L92 60L66.8 66.8L60 92L53.2 66.8L28 60L53.2 53.2Z" fill="#000"/>
          </g>
          <polygon points="60,28 60,60 53.2,53.2" fill="#F4F5F7"/>
          <polygon points="60,28 66.8,53.2 60,60" fill="#B2B7C2"/>
          <polygon points="92,60 60,60 66.8,53.2" fill="#E3E6EC"/>
          <polygon points="92,60 66.8,66.8 60,60" fill="#7D8390"/>
          <polygon points="60,92 60,60 66.8,66.8" fill="#686E7A"/>
          <polygon points="60,92 53.2,66.8 60,60" fill="#B8BDC7"/>
          <polygon points="28,60 60,60 53.2,66.8" fill="#9298A4"/>
          <polygon points="28,60 53.2,53.2 60,60" fill="#F7F8FA"/>
          <circle cx="60" cy="60" r="6.2" fill="#E85D3B"/>
          <circle className="rcb-detail-lg" cx="58.5" cy="58.5" r="2" fill="#FFB39E" opacity="0.8"/>
        </>},
milestone_ten_million: {material:"rare", tint:['#29211C', '#151210'], face: <>
          <g transform="translate(0,2.5)" opacity="0.42">
            <polygon points="60,28 80,50 68,50 68,58 52,58 52,50 40,50" fill="#000"/>
            <rect x="44" y="64" width="32" height="7" rx="3" fill="#000"/>
            <rect x="44" y="75" width="32" height="7" rx="3" fill="#000"/>
          </g>
          <polygon points="60,28 60,57 52,57 52,49.5 40,49.5" fill="#F5DFC7"/>
          <polygon points="60,28 80,49.5 68,49.5 68,57 60,57" fill="#C48F65"/>
          <rect x="44" y="63.5" width="32" height="7" rx="3.2" fill="#E9C6A5"/>
          <rect x="60" y="63.5" width="16" height="7" rx="3.2" fill="#BA855C" opacity="0.65"/>
          <rect x="44" y="74.5" width="32" height="7" rx="3.2" fill="#E85D3B"/>
          <rect x="46" y="75.6" width="14" height="2" rx="1" fill="#FFB8A3" opacity="0.65"/>
        </>},
milestone_hundred_million: {material:"epic", tint:['#242221', '#121110'], face: <>
          <g transform="translate(0,2.5)" opacity="0.45">
            <polygon points="60,29 87,44.5 87,75.5 60,91 33,75.5 33,44.5" fill="#000"/>
          </g>
          <polygon points="60,29 87,44.5 60,60 33,44.5" fill="#ECEAE5"/>
          <polygon points="33,44.5 60,60 60,91 33,75.5" fill="#9A9BA3"/>
          <polygon points="87,44.5 60,60 60,91 87,75.5" fill="#4B4C52"/>
          <polygon className="rcb-detail-lg" points="60,36 79,47 60,58 41,47" fill="none" stroke="#FFFFFF" strokeOpacity="0.55" strokeWidth="1"/>
          <polygon points="60,48 70.5,54 60,60 49.5,54" fill="#F28568"/>
          <polygon points="49.5,54 60,60 60,72 49.5,66" fill="#E85D3B"/>
          <polygon points="70.5,54 60,60 60,72 70.5,66" fill="#9E351B"/>
          <circle cx="60" cy="60" r="3.4" fill="#FFF7F2"/>
        </>},
milestone_one_billion: {material:"legendary", tint:undefined, face: <>
          <ellipse cx="60" cy="60" rx="34" ry="12.5" transform="rotate(-32 60 60)" fill="none" stroke="#A67E38" strokeWidth="3.2"/>
          <ellipse cx="60" cy="60" rx="34" ry="12.5" transform="rotate(32 60 60)" fill="none" stroke="#EBD08E" strokeWidth="3.2"/>
          <circle cx="60" cy="60" r="14.5" fill="#0C0B09"/>
          <circle cx="60" cy="60" r="12.5" fill="#E7C57D"/>
          <path d="M51 52A12.5 12.5 0 0 1 69 52A11 11 0 0 0 51 52Z" fill="#FFF5D6" opacity="0.85"/>
          <path d="M68.5 51A12.5 12.5 0 0 1 51.5 68.5A12 12 0 0 0 68.5 51Z" fill="#8C6423" opacity="0.72"/>
          <circle cx="60" cy="60" r="5.5" fill="#E85D3B"/>
          <path d="M31.5 77.8A34 12.5 -32 0 0 88.5 42.2" fill="none" stroke="#FAF0D2" strokeWidth="3.2" strokeLinecap="round"/>
          <circle className="rcb-detail-lg" cx="85" cy="40" r="2.6" fill="#FFF8E2"/>
          <circle className="rcb-detail-lg" cx="35" cy="80" r="2.2" fill="#E85D3B"/>
        </>},
milestone_full_throttle: {material:"epic", tint:['#271E1D', '#131010'], face: <>
          <g transform="translate(0,2.5)" opacity="0.45">
            <path d="M60 27L88 61H74L83 84L60 73L37 84L46 61H32Z" fill="#000"/>
          </g>
          <polygon points="60,26 60,57 32,60" fill="#F3F4F6"/>
          <polygon points="60,26 88,60 60,57" fill="#9A9DA6"/>
          <polygon points="60,44 60,72 37,83 47,58" fill="#F27C5E"/>
          <polygon points="60,44 73,58 83,83 60,72" fill="#B63C1F"/>
          <polygon points="60,52 66.5,66 60,88 53.5,66" fill="#FFF5F0"/>
          <polygon points="60,52 66.5,66 60,88" fill="#E85D3B"/>
        </>},
streak_3d: {material:"common", tint:undefined, face: <>
          <rect x="35" y="64" width="12" height="22" rx="3" fill="#8C929E"/>
          <rect x="35" y="64" width="6" height="22" rx="3" fill="#C9CED8"/>
          <rect x="54" y="51" width="12" height="35" rx="3" fill="#9DA3AF"/>
          <rect x="54" y="51" width="6" height="35" rx="3" fill="#E3E6EC"/>
          <rect x="73" y="36" width="12" height="50" rx="3" fill="#B9BFC9"/>
          <rect x="73" y="36" width="6" height="50" rx="3" fill="#F7F8FA"/>
          <circle cx="79" cy="36" r="4.8" fill="#E85D3B"/>
          <path className="rcb-detail-lg" d="M39 56L59 43L76 31" fill="none" stroke="#E4E7EC" strokeWidth="1.6" strokeOpacity="0.5" strokeLinecap="round"/>
        </>},
streak_7d: {material:"rare", tint:['#1B2421', '#111614'], face: <>
          <circle cx="60" cy="60" r="27" fill="none" stroke="#C6946B" strokeWidth="4.5" strokeDasharray="19.8 4.4" strokeLinecap="round"/>
          <circle className="rcb-detail-lg" cx="60" cy="60" r="20.5" fill="none" stroke="#8FBCAA" strokeOpacity="0.32" strokeWidth="1"/>
          <polygon points="60,44 71,60 60,76 49,60" fill="#0F1412"/>
          <polygon points="60,46 60,74 50.5,60" fill="#F3DBC2"/>
          <polygon points="60,46 69.5,60 60,74" fill="#B9845B"/>
          <circle cx="60" cy="60" r="4.2" fill="#52B788"/>
        </>},
streak_30d: {material:"epic", tint:['#1A2320', '#101513'], face: <>
          <path d="M60 88V38" stroke="#D8DBD9" strokeWidth="3.4" strokeLinecap="round"/>
          <path d="M60 76C44 75 34 65 34 52C46 53 56 61 60 72Z" fill="#70A88D"/>
          <path d="M60 76C47 71 39 63 34 52C46 53 56 61 60 72Z" fill="#B7DFC9" opacity="0.65"/>
          <path d="M60 67C76 66 86 56 86 43C74 44 64 52 60 63Z" fill="#4E856B"/>
          <path d="M60 67C73 62 81 54 86 43C74 44 64 52 60 63Z" fill="#9AD0B4" opacity="0.65"/>
          <path d="M60 54C49 52 43 44 44 34C53 36 58 43 60 51Z" fill="#E5E7EB"/>
          <path d="M60 54C71 52 77 44 76 34C67 36 62 43 60 51Z" fill="#9CA3AF"/>
          <circle cx="60" cy="30" r="5.4" fill="#E85D3B"/>
        </>},
streak_100d: {material:"legendary", tint:undefined, face: <>
          <path d="M43 72C35.2 72 29.5 66.6 29.5 60C29.5 53.4 35.2 48 43 48C51.5 48 68.5 72 77 72C84.8 72 90.5 66.6 90.5 60C90.5 53.4 84.8 48 77 48C68.5 48 51.5 72 43 72Z" fill="none" stroke="#9E742F" strokeWidth="8.5" strokeLinecap="round"/>
          <path d="M43 72C35.2 72 29.5 66.6 29.5 60C29.5 53.4 35.2 48 43 48C51.5 48 68.5 72 77 72C84.8 72 90.5 66.6 90.5 60C90.5 53.4 84.8 48 77 48C68.5 48 51.5 72 43 72Z" fill="none" stroke="#F4DFAC" strokeWidth="4.2" strokeLinecap="round"/>
          <path d="M55 54L65 66" stroke="#14120F" strokeWidth="9.5"/>
          <path d="M52 51.5L68 68.5" stroke="#FAF0D2" strokeWidth="4.4" strokeLinecap="round"/>
          <polygon points="60,28 65.5,38 60,44 54.5,38" fill="#E85D3B"/>
          <polygon points="60,28 60,44 54.5,38" fill="#FF9C82" opacity="0.7"/>
          <circle cx="60" cy="83" r="3.4" fill="#E8C984"/>
        </>},
efficiency_cache_actuary: {material:"rare", tint:['#192326', '#101618'], face: <>
          <path d="M36 54A25 25 0 0 1 80 44" fill="none" stroke="#E9C7A6" strokeWidth="5" strokeLinecap="round"/>
          <polygon points="84,48 73,46 80,37" fill="#F5DFC7"/>
          <path d="M84 66A25 25 0 0 1 40 76" fill="none" stroke="#9C704E" strokeWidth="5" strokeLinecap="round"/>
          <polygon points="36,72 47,74 40,83" fill="#C6946B"/>
          <polygon points="60,45 60,75 46,60" fill="#E8F1F3"/>
          <polygon points="60,45 74,60 60,75" fill="#7EA8B5"/>
          <circle cx="60" cy="60" r="3.6" fill="#E85D3B"/>
        </>},
efficiency_zero_waste: {material:"epic", tint:['#1B2226', '#101417'], face: <>
          <g className="rcb-detail-lg" stroke="#CBD5E1" strokeOpacity="0.32" strokeWidth="1.2" strokeLinecap="round">
            <line x1="60" y1="24" x2="60" y2="33"/><line x1="60" y1="87" x2="60" y2="96"/>
            <line x1="24" y1="60" x2="33" y2="60"/><line x1="87" y1="60" x2="96" y2="60"/>
          </g>
          <polygon points="60,31 86,60 60,89 34,60" fill="none" stroke="#D4D8DF" strokeWidth="2.4" strokeLinejoin="round"/>
          <polygon points="60,39 60,60 41,60" fill="#F1F5F9"/>
          <polygon points="60,39 79,60 60,60" fill="#94A3B8"/>
          <polygon points="41,60 60,60 60,81" fill="#64748B"/>
          <polygon points="79,60 60,81 60,60" fill="#334155"/>
          <circle cx="60" cy="60" r="5.2" fill="#E85D3B"/>
          <circle cx="58.6" cy="58.6" r="1.6" fill="#FFD2C4"/>
        </>},
efficiency_multi_engine: {material:"rare", tint:['#1F1E27', '#131318'], face: <>
          <circle className="rcb-detail-lg" cx="60" cy="60" r="24" fill="none" stroke="#E9C7A6" strokeOpacity="0.24" strokeWidth="1.2"/>
          <path d="M60 36L39 73M60 36L81 73M39 73H81" stroke="#B98760" strokeWidth="3.2" strokeLinecap="round"/>
          <circle cx="60" cy="36" r="7.5" fill="#F3DEC7"/>
          <circle cx="39" cy="73" r="7.5" fill="#D5A67E"/>
          <circle cx="81" cy="73" r="7.5" fill="#A67652"/>
          <circle cx="60" cy="60.5" r="8.8" fill="#18171D" stroke="#F3DEC7" strokeWidth="2"/>
          <circle cx="60" cy="60.5" r="4.6" fill="#E85D3B"/>
        </>},
rhythm_night_owl: {material:"rare", tint:['#1B1C28', '#101119'], face: <>
          <circle className="rcb-detail-lg" cx="60" cy="60" r="28" fill="none" stroke="#C9CDD8" strokeOpacity="0.16" strokeWidth="1" strokeDasharray="2 4"/>
          <path d="M69 81.5A25 25 0 1 1 54.5 34.5A20.5 20.5 0 1 0 80.5 70.5A24.8 24.8 0 0 1 69 81.5Z" fill="#E9DEC9"/>
          <path d="M51 39A20.5 20.5 0 0 0 76 72A24 24 0 0 1 51 39Z" fill="#B59876" opacity="0.48"/>
          <polygon points="77,35 79.8,42.2 87,45 79.8,47.8 77,55 74.2,47.8 67,45 74.2,42.2" fill="#E85D3B"/>
          <circle className="rcb-detail-lg" cx="84" cy="60" r="2.2" fill="#E9DEC9" opacity="0.75"/>
        </>},
rhythm_dawn_pioneer: {material:"rare", tint:['#291E18', '#15110E'], face: <>
          <g stroke="#F2D4B6" strokeWidth="2.8" strokeLinecap="round">
            <line x1="60" y1="31" x2="60" y2="40"/>
            <line x1="39" y1="40" x2="45" y2="46"/><line x1="81" y1="40" x2="75" y2="46"/>
            <line x1="30" y1="58" x2="38" y2="58"/><line x1="90" y1="58" x2="82" y2="58"/>
          </g>
          <path d="M41 69A19 19 0 0 1 79 69Z" fill="#E85D3B"/>
          <path d="M46 69A14 14 0 0 1 74 69Z" fill="#F5C396" opacity="0.8"/>
          <line x1="29" y1="73" x2="91" y2="73" stroke="#F5E4D0" strokeWidth="4" strokeLinecap="round"/>
          <line className="rcb-detail-lg" x1="38" y1="81" x2="82" y2="81" stroke="#C6946B" strokeWidth="2" strokeOpacity="0.6" strokeLinecap="round"/>
        </>},
rhythm_all_day_engine: {material:"epic", tint:['#1D2026', '#111317'], face: <>
          <path d="M60 32A28 28 0 0 1 60 88" fill="none" stroke="#E85D3B" strokeWidth="6.2" strokeLinecap="round"/>
          <path d="M60 88A28 28 0 0 1 60 32" fill="none" stroke="#9AA5B8" strokeWidth="6.2" strokeLinecap="round"/>
          <circle className="rcb-detail-lg" cx="60" cy="60" r="21" fill="none" stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="1"/>
          <polygon points="60,40 63,60 57,60" fill="#F8FAFC"/>
          <polygon points="75,68 58.5,62.2 61.5,57.5" fill="#CBD5E1"/>
          <circle cx="60" cy="60" r="5.5" fill="#E85D3B"/>
          <circle cx="60" cy="60" r="2.2" fill="#FFF7F2"/>
        </>},
rank_top_50: {material:"rare", tint:['#252019', '#14120E'], face: <>
          <rect x="31" y="67" width="16" height="15" rx="2.5" fill="#A97952"/>
          <rect x="52" y="57" width="16" height="25" rx="2.5" fill="#EBC8A4"/>
          <rect x="60" y="57" width="8" height="25" rx="2" fill="#C49166" opacity="0.55"/>
          <rect x="73" y="71" width="16" height="11" rx="2.5" fill="#8B613F"/>
          <polygon points="60,29 63.8,39.2 74,43 63.8,46.8 60,57 56.2,46.8 46,43 56.2,39.2" fill="#F8E7D2"/>
          <polygon points="60,29 63.8,39.2 74,43 60,43" fill="#CFA077" opacity="0.5"/>
          <circle cx="60" cy="43" r="3" fill="#E85D3B"/>
        </>},
rank_top_10: {material:"epic", tint:['#231F1C', '#12100E'], face: <>
          <polygon points="60,34 60,82 32,82" fill="#ECEAE5"/>
          <polygon points="60,34 88,82 60,82" fill="#7D7E86"/>
          <polygon points="60,52 60,82 43,82" fill="#B8BAC2"/>
          <polygon points="60,52 77,82 60,82" fill="#46474D"/>
          <polygon points="60,23 64.5,31.5 60,38 55.5,31.5" fill="#E85D3B"/>
          <polygon points="60,23 60,38 55.5,31.5" fill="#FFA188" opacity="0.65"/>
        </>},
rank_daily_champion: {material:"legendary", tint:undefined, face: <>
          <g transform="translate(0,2.5)" opacity="0.45">
            <path d="M32 73L37 42L51 55L60 32L69 55L83 42L88 73Z" fill="#000"/>
            <rect x="34" y="77" width="52" height="8" rx="3.5" fill="#000"/>
          </g>
          <polygon points="60,32 60,73 32,73 37,42 51,55" fill="#F8E7BD"/>
          <polygon points="60,32 69,55 83,42 88,73 60,73" fill="#C79948"/>
          <polygon points="60,32 60,73 51,55" fill="#E7C57D"/>
          <rect x="34" y="76.5" width="52" height="8" rx="3.5" fill="#E8C984"/>
          <rect x="60" y="76.5" width="26" height="8" rx="3.5" fill="#A97D32" opacity="0.62"/>
          <polygon points="60,52 66.5,61 60,70 53.5,61" fill="#E85D3B"/>
          <polygon points="60,52 60,70 53.5,61" fill="#FF9D82" opacity="0.55"/>
          <circle className="rcb-detail-lg" cx="37" cy="39.5" r="2.6" fill="#FFF7DF"/>
          <circle className="rcb-detail-lg" cx="60" cy="29.5" r="3" fill="#FFF7DF"/>
          <circle className="rcb-detail-lg" cx="83" cy="39.5" r="2.6" fill="#FFF7DF"/>
        </>},
} as const
