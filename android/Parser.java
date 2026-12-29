package kr.ledger.notice;
import java.util.regex.*;
final class Parser {
 static String parse(String input){
  String s=input.replace("\r","").replaceAll("[\\p{Cf}]","").trim();
  if(s.matches("(?is).*(취소|거절|인증|가승인|비밀번호|해외|USD|광고|승인실패|승인오류|승인요청|할부|한도초과).*"))return null;
  Matcher m=Pattern.compile("([0-9][0-9,]*)\\s*원\\s*일시불\\s*,?\\s*([01]\\d/[0-3]\\d [0-2]\\d:[0-5]\\d)\\s*\\n([^\\n]+)").matcher(s);
  String amt,time,shop;
  if(m.find()&&s.substring(0,m.start()).contains("승인")){
   amt=m.group(1);time=m.group(2);shop=m.group(3);
  }else{
   m=Pattern.compile("(?m)^([^\\n]+)\\n\\s*([0-9][0-9,]*)원(?:[ ·]*일반승인)?\\s*[^\\n]{0,60}승인\\s*일시불\\s*,?\\s*([01]\\d/[0-3]\\d [0-2]\\d:[0-5]\\d)").matcher(s);
   if(!m.find())return null;
   shop=m.group(1);amt=m.group(2);time=m.group(3);
  }
  shop=shop.trim();
  if(shop.isEmpty()||shop.length()>80||shop.startsWith("누적")||shop.contains("잔액")||!amt.matches("(?:[1-9]\\d{0,8}|[1-9]\\d{0,2}(?:,\\d{3}){1,2})"))return null;
  return "현대 승인\n"+amt.replace(",","")+"원 일시불, "+time+"\n"+shop;
 }
}