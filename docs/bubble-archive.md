# 버블 아카이브 (활동 기록함)

졸업생이 자기소개서·수상·대외활동·자격증 같은 기록과 파일을 모아 두고, 그 기록으로 자기소개서 소재를 찾고 초안을 받는 기능이다.
기능의 틀과 데이터 모양은 [BubbleArchive](https://github.com/SeungbeenYoo/BubbleArchive)를 따른다. 화면 코드는 이 저장소에 넣지 않았다.

**상태: DB와 서버 API까지 만들었고 화면은 연결하지 않았다.** 메뉴에도 나오지 않는다.

## 서버 API

로그인한 졸업생만 쓴다. 오류는 `{code, message}`로 돌려준다 (`lib/bubble/api.ts`).

| 경로                       | 방식        | 하는 일                                                         |
| -------------------------- | ----------- | --------------------------------------------------------------- |
| `/api/bubble`              | GET         | 이름, 화면 설정, 학교 이름, 커리어 라운지 링크, AI 사용 가능    |
| `/api/bubble/records`      | GET         | 기록 목록. `next`를 `?after=`로 넘겨 빈 목록이 나올 때까지 읽기 |
| `/api/bubble/records/[id]` | PUT, DELETE | 기록 저장, 삭제 (멱등)                                          |
| `/api/bubble/settings`     | PUT         | 카테고리, 보기 방식, 버블 위치, 링크                            |
| `/api/bubble/files`        | POST        | `{type, size}` → `{id, url}`. 브라우저가 `url`에 PUT으로 올림   |
| `/api/bubble/files/[id]`   | GET, DELETE | 1분짜리 서명 주소로 보내기, 삭제                                |
| `/api/bubble/ai`           | POST        | 파일 분류, 소재 찾기, 초안 (`lib/ai/bubble.ts`의 입력 모양)     |

## BubbleArchive 화면에 연결할 때

화면은 `window.claude.use(이름)`으로만 저장소·파일·AI를 부른다. 아래처럼 바꿔 주는 어댑터를 끼우면 된다.

| 화면이 부르는 것             | 연결할 API                                                                 |
| ---------------------------- | -------------------------------------------------------------------------- |
| `db` 의 `records`            | `/api/bubble/records`, 기록 모양은 화면의 `recBody`와 같다                 |
| `db` 의 `meta/settings`      | `/api/bubble`의 `settings`, `/api/bubble/settings`                         |
| `user`                       | `/api/bubble`의 `user`                                                     |
| `assets`, `/_blob/<id>` 읽기 | `/api/bubble/files`                                                        |
| `sample`                     | `/api/bubble/ai`. 프롬프트 대신 문항과 기록을 보낸다. 이미지는 받지 않는다 |
| `downloads`                  | 서버가 필요 없다 (브라우저 내려받기)                                       |

화면이 쓰는 외부 스크립트(pdf.js, three, jspdf, mammoth)와 구글 글꼴은 지금 CSP(`lib/security/headers.ts`)에서 막힌다. 동영상 미리보기에는 `media-src blob:`이 필요하다.

## 규칙

- 기록과 파일은 본인만 본다. 상담사와 관리자에게도 보이지 않는다.
- 탈퇴하면 기록은 바로, 파일은 다른 첨부와 같은 보관 기간이 끝난 뒤 지운다. 내 정보 내려받기에 기록이 들어간다.
- AI로 보내기 전에 가명화한다. 하루 횟수, 기록 개수, 파일 합계는 settings의 `bubble.*`이다.
- 파일은 20MB 이하 PDF·이미지·텍스트·영상만 받는다. HTML과 SVG는 받지 않는다.
