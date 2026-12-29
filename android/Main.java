package kr.ledger.notice;
import android.app.Activity;
import android.content.*;
import android.graphics.*;
import android.os.Bundle;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
public class Main extends Activity {
 LinearLayout panel;
 SharedPreferences prefs;
 TextView status;
 Switch enabled;
 int dp(int v){return (int)(getResources().getDisplayMetrics().density*v);}
 TextView label(String s,int size){
  TextView t=new TextView(this);t.setText(s);t.setTextSize(size);t.setTextColor(Color.rgb(28,45,68));t.setPadding(0,dp(10),0,dp(10));panel.addView(t);return t;
 }
 void action(String title,View.OnClickListener handler){
  Button b=new Button(this);b.setText(title);b.setOnClickListener(handler);panel.addView(b);
 }
 public void onCreate(Bundle state){
  super.onCreate(state);
  getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
  prefs=getSharedPreferences("prefs",0);
  ScrollView scroll=new ScrollView(this);
  panel=new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);panel.setPadding(dp(22),dp(48),dp(22),dp(52));
  scroll.addView(panel);setContentView(scroll);
  label("가계부 알림",28).setTypeface(Typeface.DEFAULT_BOLD);
  label("현대카드 국내 일시불",18);
  label("알림 접근 권한은 모든 앱에 적용됩니다. 이 앱은 현대카드 승인에서 금액·시각·가맹점만 추려 가계부로 전송합니다. 취소·해외·할부는 직접 확인하세요.",15);
  action("가계부 열기  ↗",v->startActivity(new Intent(Intent.ACTION_VIEW,android.net.Uri.parse("https://choi-ilkwon.github.io/household-ledger/index.html"))));
  label("설정 → 현대카드 알림 접수함 → 연결 설정에서 본문 p_key를 복사하세요. 새 키를 발급하면 이전 연결이 중단됩니다.",15);
  EditText k=new EditText(this);k.setHint("접수 키 붙여넣기");k.setSingleLine(true);k.setInputType(129);k.setSaveEnabled(false);k.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);panel.addView(k);
  action("키 저장",v->{
   String val=k.getText().toString().trim();
   if(!val.matches("[0-9a-f]{64}")){k.setError("본문 p_key 64자리를 확인하세요");return;}
   prefs.edit().putString("key",val).apply();k.setText("");refresh();
  });
  action("알림 접근 허용 설정",v->startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)));
  enabled=new Switch(this);enabled.setText("현대카드 자동 전송");enabled.setTextSize(18);enabled.setMinHeight(dp(56));panel.addView(enabled);
  enabled.setChecked(prefs.getBoolean("enabled",false));
  enabled.setOnCheckedChangeListener((v,on)->{prefs.edit().putBoolean("enabled",on).apply();refresh();});
  status=label("",15);
  action("상태 새로고침",v->refresh());
  action("이 기기의 키와 기록 지우기",v->new android.app.AlertDialog.Builder(this).setMessage("이 기기에서 자동 전송을 끄고 키와 기록을 지울까요? 서버 내역은 유지됩니다.").setPositiveButton("지우기",(d,i)->{enabled.setChecked(false);prefs.edit().clear().apply();refresh();}).setNegativeButton("취소",null).show());
 }
 public void onResume(){super.onResume();refresh();}
 void refresh(){
  boolean saved=prefs.contains("key");enabled.setEnabled(saved);
  status.setText((saved?"키 저장됨":"키 필요")+" · "+(Listener.connected?"알림 연결됨":"알림 연결 대기")+"\n\n최근 처리 기록\n"+prefs.getString("history","아직 처리한 알림이 없습니다."));
 }
}