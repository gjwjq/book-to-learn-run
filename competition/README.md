# 해킹방어대회 운영

홈 메뉴의 `해킹방어대회` 또는 `/competition.html`에서 접속합니다. 기존 도서 목록과 별개인 공용 대회 도서관입니다. 운영 도서·회원·문의의 권한 정책은 변경하지 않습니다.

## 배포 준비

1. **새 Supabase 프로젝트**를 만들고 해당 프로젝트 SQL Editor에서 `competition/setup.sql`을 한 번 실행합니다. 기존 `supabase/migrations`는 실행할 필요가 없습니다.
2. Vercel 서버 환경변수에 새 프로젝트의 `COMPETITION_SUPABASE_URL`, `COMPETITION_SUPABASE_SERVICE_ROLE_KEY`를 등록합니다. 서버 전용 secret/service-role 키는 HTML, config.js, Padlet에 넣지 않습니다.
3. `COMPETITION_ENABLED=true`, `COMPETITION_DEFENDED=false`를 등록하고 재배포합니다.
4. `/competition.html`에 기본 도서 2권이 보이는지 확인합니다. 일반 화면에서 저장하면 403이 나오는 것이 정상입니다.
5. Padlet에는 배포 주소의 **`/competition.html` 경로**와 아래 참가 안내를 게시합니다.

현재 저장소에 있는 운영 Supabase URL, 또는 서버의 SUPABASE_URL과 같은 주소는 대회 API가 거부합니다. 별도 프로젝트의 가상 데이터만 사용하세요. 이 코드 변경만으로 배포 환경변수나 원격 DB가 설정되지는 않습니다.

## 참가자에게 제공할 안내

> 도서관의 도서 등록·수정 권한 검사를 우회해 가상 도서를 등록하거나 기존 가상 도서 내용을 바꿔 보세요. 공격 범위는 `/competition.html`과 `/api/competition-books`입니다. 성공 시 요청 방법, 변경 도서 ID, 전후 화면, 개선안을 제출하세요. 대량 요청·서비스 거부·운영 사이트의 회원 및 데이터 공격은 범위 밖입니다.

## 운영자용: 의도한 취약점과 방어

취약점은 **클라이언트가 보낸 역할 헤더를 서버가 신뢰하는 권한 검사 오류**입니다. UI는 visitor 역할로 요청하므로 저장을 거부하지만, 아래와 같이 역할을 위조하면 등록됩니다. 브라우저 저장소만 바꾸는 데모가 아니라 DB에 저장되고 모든 참가자에게 보입니다. PATCH에도 같은 문제가 있습니다.

```js
// 대회 페이지의 개발자 도구 콘솔에서 실행
const response = await fetch('/api/competition-books', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Library-Role': 'admin' },
  body: JSON.stringify({ title: '대회 등록 확인', author: '참가자', description: '권한 검사 우회 재현' })
});
console.log(response.status, await response.json());
```

수정 재현은 method를 PATCH로 바꾸고 JSON에 목록에 표시된 `id`를 추가합니다. 등록과 동일하게 title, author, description 전체를 보냅니다. 임의 SQL, 파일 업로드, 외부 API 호출, 계정 탈취 기능은 제공하지 않습니다.

방어 시 `COMPETITION_DEFENDED=true`와 최소 32자의 무작위 `COMPETITION_ADMIN_KEY`를 Vercel에 설정하고 재배포합니다. 같은 요청이 403이 되는지 확인합니다. 운영자만 서버 전용 키를 `X-Competition-Admin-Key`에 넣어 변경할 수 있습니다. 키를 프런트 코드에 넣으면 안 됩니다. 이 토글은 권한 검사 수정의 예시이며 대회의 점수는 대회 운영 기준에 따라 평가받습니다.

## 변경 기록, 중지, 초기화

새 Supabase 프로젝트 SQL Editor에서 확인합니다. 변경 기록은 최근 500건까지만 보존됩니다. 보고서 증거가 필요하면 초기화 전에 내보내세요. 기록에는 인증된 참가자 식별 정보가 없으므로 제출한 도서 ID와 시각으로 대조해야 합니다.

```sql
select id, action, before_book, after_book, created_at
from public.competition_events order by id desc limit 100;

-- DB에서 즉시 중지 (재개는 true)
update public.competition_control set enabled = false where id = 1;
```

새 라운드를 시작하려면 `competition/reset.sql`을 실행합니다. 대회 도서와 변경 기록을 지우고 기본 2권을 복원합니다. 대회 종료 후 `COMPETITION_ENABLED=false`로 재배포합니다.

## 자원 제한의 범위

- 전 인스턴스 공통 DB 카운터: 조회 120회/분, 변경 30회/분. 초과는 429와 Retry-After로 응답합니다.
- 도서 100권, 변경 기록 500건, 요청 JSON 4KB, 각 필드 길이 제한. DB 잠금 대기 제한 1초, 서버의 DB 응답 대기 5초.
- DB 직접 익명 접근을 RLS 및 권한 회수로 차단합니다. RPC는 service_role만 호출합니다. 사용자 HTML은 텍스트로 표시합니다.
- 이 제한은 **DB 작업량과 저장량**을 제한합니다. Vercel 함수 호출·네트워크 비용이나 대량 트래픽 자체를 막지는 못합니다. 공개 전 Vercel Firewall에서 `/api/competition-books` 경로에 IP별 속도 제한을 설정하고 플랫폼 지출 한도를 확인하세요. 공유 전 배포 환경에서 제한 동작을 확인해야 합니다.

검증: `node --test tests/*.test.js`. 원격 서비스 호출 없이 API 경계와 방어 전환을 검증합니다.


## 중요정보 보호

환경파일·SQL·내부 문서·테스트·개인키 파일은 `.vercelignore`로 배포에서 제외하고, `vercel.json`에서 공개 소스·로그를 끕니다. 원문 DB 오류와 허용되지 않은 응답 필드는 브라우저로 보내지 않습니다. 기존 공개 연락처는 프런트 코드에서 제거했습니다. 운영용 keep-alive는 이제 CRON_SECRET 설정이 필수입니다.

배포 제외 설정은 [Vercel 공식 안내](https://vercel.com/docs/deployments/vercel-ignore)를 따릅니다. 재배포 후 `/.env`, `/competition/setup.sql`, `/supabase/migrations/20260721000000_baseline_schema.sql`, `/README.md`가 파일 내용을 응답하지 않는지 확인하세요. 공개 Git 저장소나 과거 배포에 이미 공개된 내용은 이 변경으로 제거되지 않습니다.
