package kr.ledger.notice;
public class Test {
 public static void main(String[] args){
  String s="현대 TEST 승인\n1,234원 일시불, 01/02 09:00\n예시상점\n누적99,999원";
  String expected="현대 승인\n1234원 일시불, 01/02 09:00\n예시상점";
  for(String a:new String[]{s,"예시상점\n1,234원 일반승인\n현대 TEST 승인 일시불, 01/02 09:00",s.replace("\n","\r\n")})if(!expected.equals(Parser.parse(a)))throw new AssertionError();
  for(String a:new String[]{"거절","취소","해외","인증","광고","가승인","할부","비밀번호"})if(Parser.parse(a+s)!=null)throw new AssertionError();
  System.out.println("11 tests passed");
 }
}