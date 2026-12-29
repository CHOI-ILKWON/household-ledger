package kr.ledger.notice;
import android.app.Notification;
import android.service.notification.*;
import android.content.*;
import java.net.*;
import java.io.*;
import java.util.concurrent.*;
import org.json.*;
public class Listener extends NotificationListenerService {
 static final ExecutorService worker=Executors.newSingleThreadExecutor();
 static volatile boolean connected;
 public void onListenerConnected(){connected=true;}
 public void onListenerDisconnected(){connected=false;}
 static void log(SharedPreferences p,String msg){
  String line=new java.text.SimpleDateFormat("MM/dd HH:mm",java.util.Locale.KOREA).format(new java.util.Date())+"  "+msg;
  String history=line+"\n"+p.getString("history","");
  p.edit().putString("history",history.substring(0,Math.min(600,history.length()))).apply();
 }
 public void onNotificationPosted(StatusBarNotification n){
  if(!"com.hyundaicard.appcard".equals(n.getPackageName()))return;
  SharedPreferences p=getSharedPreferences("prefs",0);
  Notification a=n.getNotification();
  if(!p.getBoolean("enabled",false)||(a.flags&Notification.FLAG_GROUP_SUMMARY)!=0)return;
  String title=a.extras.getCharSequence(Notification.EXTRA_TITLE,"").toString();
  String body=a.extras.getCharSequence(Notification.EXTRA_BIG_TEXT,"").toString();
  if(body.isEmpty())body=a.extras.getCharSequence(Notification.EXTRA_TEXT,"").toString();
  String data=Parser.parse(title+"\n"+body);
  if(data==null){log(p,"제외 · 국내 승인 형식 불일치");return;}
  String key=p.getString("key","");
  worker.execute(()->send(p,key,data));
 }
 static void send(SharedPreferences p,String key,String data){
  if(!p.getBoolean("enabled",false)||!key.equals(p.getString("key","")))return;
  if(!key.matches("[0-9a-f]{64}")){log(p,"접수 키 확인 필요");return;}
  HttpURLConnection c=null;
  try{
   c=(HttpURLConnection)new URL("https://uslxvhjygphbmeymrghz.supabase.co/rest/v1/rpc/hyundai_inbox").openConnection();
   c.setInstanceFollowRedirects(false);c.setConnectTimeout(10000);c.setReadTimeout(15000);
   c.setRequestMethod("POST");c.setDoOutput(true);
   c.setRequestProperty("apikey","sb_publishable_NIK5V40mVOZrMvZ3MByocw_bqSqjflN");
   c.setRequestProperty("Content-Type","application/json");
   try(OutputStream out=c.getOutputStream()){out.write(new JSONObject().put("p_key",key).put("p_text",data).toString().getBytes("UTF-8"));}
   int code=c.getResponseCode();
   if(code!=200){log(p,"전송 실패 HTTP "+code);return;}
   try(BufferedReader r=new BufferedReader(new InputStreamReader(c.getInputStream(),"UTF-8"))){
    String value=r.readLine().replace("\"","").trim();
    log(p,value.equals("received")?"접수 완료 · 가계부에서 확인":value.equals("duplicate")?"중복 접수":value.equals("invalid")?"접수 키 오류":value.equals("limit")?"접수 한도 도달":"서버 등록 보류");
   }
  }catch(Exception e){log(p,"통신 오류 · 접수함 확인 필요");}finally{if(c!=null)c.disconnect();}
 }
}