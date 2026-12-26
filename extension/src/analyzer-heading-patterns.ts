// The words of titles, captions and notes: what registers, what changes an account, and what only tells of it.

// What follows a Japanese registration when the text is about it, changes it, or is for those who have it.
const JP_ABOUT = '(?:(?:情報|内容)?の?ご?(?:変更|編集|更新|設定|解除|削除|案内|流れ|方法(?!の選択|を選)|手順|規約|メリット|特典|条件|ガイド|ヘルプ|注意|完了|退会)|[がはを]?お?済|について|とは)';
// What a title or a call to register opens with. Signing up for a newsletter creates no account.
export const REGISTRATION = new RegExp(`^(?:(?:(?:(?:新規|無料)*(?:会員|メンバー|ユーザー?|アカウント)[のを]?(?:新規|無料)?|(?:新規|無料)+)登録|(?:新規|無料)*アカウント[のを]?(?:新規|無料)?作成)(?!${JP_ABOUT})|` +
  '(?:(?:account|member|user) )?(?:sign[ -]?up|registration)\\b|register\\b|create (?:(?:an?|your|my|new|free) )*account\\b)' +
  '(?!(?: (?:now|today|here|online|free))* (?:for|to) .*\\b(?:newsletters?|mailing lists?|updates|offers|deals)\\b)');
// A text about the registration, or a registration of something other than an account.
export const NO_ACCOUNT = new RegExp('^(?:(?:account|member|user) )?(?:sign[ -]?up|register|registration) (?:(?:guide(?:lines?)?|terms|polic(?:y|ies)|rules|faqs?|help|instructions|requirements|benefits|fees?)|' +
  '(?:(?:now|today|here|online|for|an?|the|this|our|your|my|new|free|upcoming|next) )*(?:(?!(?:with|and|or|by|in|to)\\b)\\w+ )?(?:newsletters?|webinars?|events?|conferences?|workshops?|seminars?|sessions?|class(?:es)?|courses?|tournaments?|competitions?|contests?|giveaways?|' +
  'products?|devices?|appliances?|warrant(?:y|ies)|domains?|vehicles?|purchases?|pets?|interest))\\b');
// The name of a place for children, whose possessive is nobody's, unless it is that of the user's children or what follows is data about them.
export const PLACE = "(?<!\\b(?:your|my) )children['’]s (?:hospital|museum|clinic|cent(?:er|re)|theat(?:er|re)|library|place(?! of)|foundation|charity)s?\\b" +
  '(?! (?:\\w[\\w-]* )?(?:(?:record|number|id|portal id|(?:user)?name|account|profile|detail|phone|contact|e-?mail|date[ -]of[ -]birth|birth ?date|birthday(?! part)|(?:log|sign)[ -]?in|password|credential|nickname|dob|pin)s?|(?:address|info)\\w*)\\b)';
// Titles that do not keep the fields for the registrant: they name whose data they register.
export const REGISTERS_OTHER = new RegExp('^(?:(?:\\w+ )?regist(?:er|ration)\\b[^(\\-–—]*\\b|(?:(?:\\w+ )?sign[ -]?up(?: for)?|create (?:(?:an?|your|my|new|free) )*account for) (?:(?:an?|the|your|my|new|another) )*)' +
  `(?:shipping|billing|delivery|recipient|address|guardian|parent|(?!${PLACE})child(?:ren)?\\b|spouse|emergency)(?! portal)`);
export const OWN_OR_OFFERED = /\be-?mail address|\b(?:free|no|without|save) (?:shipping|billing|delivery)\b/g;
// A step number or marker before a caption is not part of its subject.
export const CAPTION_PREFIX = /^(?:(?:step|ステップ|手順) ?\d+(?: ?(?:of|\/) ?\d+)?(?: ?[:.)、\-–—])? ?|\(?\d+[.):、] ?|[*※・■□●○◎◆◇★☆▲△▼▽▶▷「『《〔]+ ?)/;
// A caption that only counts steps or pages says nothing about the form.
export const STEP_CAPTION = /^[([]?(?:(?:step|page|ステップ|ページ|手順) ?\d+(?: ?(?:of|\/) ?\d+)?|第? ?\d+ ?(?:of|\/) ?\d+ ?(?:ステップ|ページ)?|第? ?\d+ ?(?:ステップ|ページ)目?)[)\]]?$/;
// Other calls to register, and what the same words may link to instead: a sign-in service, or a text about the registration.
export const CALL = new RegExp('^(?:(?:今すぐ|まずは)?(?:無料で?|新規|会員|メンバー|ユーザー?|アカウント)*登録(?:$|は|する|して)|無料でアカウントを?作成|今すぐ.*登録|会員になる|(?:get started|become a member)\\b|' +
  'join\\b(?! (?:(?:our|the|us (?:on|in|at))\\b|.*\\b(?:discord|slack|telegram|newsletter|webinar|waitlist)\\b)))');
export const NO_CALL = new RegExp('\\b(?:with|via) (?:(?:your|an?|my) )?(?:google|apple|facebook|meta|github|gitlab|microsoft|twitter|x|line|yahoo|amazon|linkedin|discord|slack|rakuten|sso|saml|passkey|e-?mail|phone)\\b|' +
  '\\b(?:using|terms|policy|guide|help)\\b|[^料分秒]で(?:新規|会員|無料)*登録|規約|流れ|方法|手順|について|とは|済み|ガイド|ヘルプ|メルマガ|の(?:メリット|特典|条件|ご?案内)');

// A note behind the first words of a caption, in brackets or after a mark.
export const NOTE = /(?!^)(?:[([【]([^)\]】]*)[)\]】]?|※(.*))/g;
// What is done to login data or an account that exists. An advice not to forget it is no recovery.
export const JP_CHANGE = '変更|編集|更新|再[設発登作通取]|(?:復旧|回復|復元)(?!用)|リセット|忘れ(?!な|ず)|削除|解除|退会';
export const CHANGE = '(?:reset|chang|updat|edit|recover|forgot|delet)';
export const RESTORE = '(?:recovering|restor(?:e|ing)) (?:access to )?(?:(?:your|the|my) )?account';
export const CHANGES = new RegExp(`${JP_CHANGE}|(?:アカウント|会員|プロフィール)(?:情報)?の?設定|\\b(?:${CHANGE}|${RESTORE}|` +
  `manage (?:(?:your|the|my) )?(?:(?:user|member|personal|security|log[ -]?in|sign[ -]?in) )?(?:account|profile|password|credentials|settings|log[ -]?in|sign[ -]?in))|^(?:(?:your|my) )?(?:(?:account|security) )*(?:settings|preferences|security)(?:[.!]|$)`);
// A note that something cannot be changed, or that news are sent, offers no change.
export const NO_CHANGE = /(?:変更|編集|更新)(?:は?不可|.{0,5}(?:でき|出来)ません)|\bcan(?:not| not|['’]t) be (?:changed|edited|updated|modified)\b|\b(?:for|send|get|receive|e-?mail|order|news)(?: (?!password|log|sign)\w+){0,2} updates\b(?! (?:to|of)\b)/g;
// One about what the data serves, about later or about a change elsewhere asks for nothing, unless it offers a change on this page. Who forgot
// something is here to recover it.
export const SERVES = /[にで](?:使用|使い|利用|必要)[^のな]*$|定期的に|^used\b/;
export const LATER = /(?:後|あと)(?:から|で)|登録後(?!の[^はがも可]*$)|\blater\b|\bafter (?:sign|regist)/;
export const ANYTIME = /いつでも|\balways\b|any ?time/;
export const ELSEWHERE = /マイページ(?:から|で|に)|(?:合わ?せ|連絡|知らせ)(?:$|[、。]|くだ|下さ|から|へ|フォーム|窓口)|\b(?:in|from|via) (?:(?:your|the|my) )?(?:\w+ )?(?:account|profile|settings|dashboard)\b|\bcontact (?:us|support)\b/;
export const NOW = /今すぐ|この(?:ページ|画面|フォーム)|\b(?:now|this (?:page|form|screen))\b/;
export const HERE = /こちら|ここ|下記|以下(?:の|から)|\b(?:here|below)\b/;
export const RECOVERS = /再[設発]|(?:復旧|回復|復元)(?!用)|リセット|忘れ(?!な|ず)|\b(?:reset|recover|forgot|restor(?:e|ing) .*\baccount)/;
// A recovery at a later time is an offer for then, and without such words a request.
export const PERMITS = /(?:再[設発]|復旧|回復|復元|リセット).*(?:でき|出来|可能)|\b(?:can|able)\b.*\b(?:reset|recover|restore)/;
// Where a note goes on to something else. A condition or topic before a comma belongs to what follows.
export const CLAUSE = /[.!?;。]|(?<!は|場合|際|時|後|とき|方)、|(?<!(?:^|[.!?;,] ?)(?:to|if|when)\b[^,.]*), (?=you can|always|later|after)|,? (?:and )?(?:then|always (?:use|choose|keep)|(?<=and )(?:sign|log)[ -]?in)\b/;
// To change something, by a verb or by a clause that names nothing else, which no advice behind it takes back.
export const DEMANDS = new RegExp('^ ?(?:please )?(?:change|update|edit|delete|manage) (?:your|the|my|password|account|profile|credentials|user|member|personal|log|sign)|^ ?(?:(?:your|my|account|security|password|profile|log[ -]?in|e-?mail) )+(?:settings|preferences|security|changes?|updates?)$|' +
  '(?:[のを]|^(?:パスワード|アカウント|会員|プロフィール|ログイン|登録|メールアドレス)(?:情報|内容)?)(?:変更|編集|更新|削除)(?:する|し|(?:し|致し|いたし)ます|して(?:ください|下さい)?)?$|^(?:アカウント|会員|プロフィール)(?:情報)?の?設定$');

// A caption of the registrant's own data divides a registration instead of replacing its title.
export const PART_CAPTION = /^(?:(?:your|account|basic|personal|user|member|contact|log[ -]?in|sign[ -]?in) )+(?:details|info(?:rmation)?|credentials|profile|name|address)$|^(?:お客様|会員|基本|個人|ご?登録|ユーザー?|アカウント|ログイン|ご?連絡先)の?(?:情報|プロフィール)(?:の?ご?(?:入力|登録))?$/;

// That its fields are required or optional, or may be changed later, makes a caption no other.
// Only for text whose spaces are collapsed, as it looks for the end of each run of them from every space.
export const NECESSITY = /[(\[【]?\s*(?:(?:入力)?(?:必須|任意)(?:項目|事項)?|required|optional|mandatory)\s*[)\]】]?/g;

// A note made up of nothing but these words. Any other, such as whose data it is, makes another caption.
export const NECESSITY_NOTE = /^(?=.*(?:必須|任意|required|optional|mandatory))(?:[ *※:=.,。のがはにを]|全て|すべて|全|入力|必須|任意|項目|事項|欄|印|マーク|です|となり|になり|ます|all|these|the|an?|fields?|items?|information|are|is|marked|with|by|indicates?|denotes?|means|asterisks?|required|optional|mandatory)+$/;
